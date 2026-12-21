/**
 * Owns the active audio engine and the switch between Standard (Web Audio) and the native modes.
 * Depends only on interfaces, so the release order, device carry-over, kit reload, stale switches
 * and fallback are tested with fake engines and UI.
 */
import type { AudioEngine, LoadProgress } from './audio-engine';
import type { SoundSettingsValues } from '../ui/sound-settings';
import { CancelledError, messageOf } from '../../shared/errors';
import type { NativeMode, NativeStatus } from '../../shared/ipc';
import { DRUM_PIECES } from '../drums/drum-map';
import { NativeEngineError, NativeFailure } from './native-audio-engine';
import { AudioEngineMode, NATIVE_MODE_FOR, activateMode, failureReason, fallbackFor, translateDeviceId } from './engine-switch';

export interface ControllerUi {
  /** lockPickers: also lock the kit and output pickers (only when a native engine is involved). */
  setEngineBusy(busy: boolean, lockPickers: boolean): void;
  /** device: the device Ultra low has taken over (null otherwise). */
  setActiveEngine(mode: AudioEngineMode, reason: string | null, device: string | null): void;
  setOutputDeviceId(id: string | null): void | Promise<void>;
  setError(message: string | null): void;
  setCredits(text: string | null): void;
  setLoading(p: LoadProgress | null): void;
}

export interface WebEngineLike extends AudioEngine {
  acquire(): void;
}

export interface NativeEngineLike extends AudioEngine {
  start(mode: NativeMode, deviceName: string | null): Promise<unknown>;
  openedDevice(): string | null;
  onFailure(cb: (failure: NativeFailure) => void): void;
  onDeviceChange(cb: () => void): void;
}

export interface ControllerDeps {
  web: WebEngineLike;
  native: NativeEngineLike | null;
  nativeStatus(): NativeStatus;
  ui(): ControllerUi | null;
  values(): SoundSettingsValues;
  /** Updates the sound settings and persists them. */
  updateValues(patch: Partial<SoundSettingsValues>): void;
  resetLatency(): void;
}

export class EngineController {
  private current: AudioEngine;
  private mode: AudioEngineMode = 'standard';
  private switchToken = 0;
  private kitToken = 0;
  /** A failure is handled once per committed mode. */
  private failureHandled = false;
  private busy = false;
  /** True between releasing the old engine and committing the new one: no engine may load. */
  private uncommitted = false;

  constructor(private readonly deps: ControllerDeps) {
    this.current = deps.web;
    deps.native?.onFailure((failure) => this.onNativeFailure(failure));
    deps.native?.onDeviceChange(() => deps.resetLatency());
  }

  get audio(): AudioEngine {
    return this.current;
  }

  get activeMode(): AudioEngineMode {
    return this.mode;
  }

  isBusy(): boolean {
    return this.busy;
  }

  private setBusy(busy: boolean, lockPickers = false): void {
    this.busy = busy;
    this.deps.ui()?.setEngineBusy(busy, busy && lockPickers);
  }

  /**
   * Starts `requested` (falling back on failure), releases the other engine, carries the output
   * device over by name, re-applies volumes and reloads the kit. A newer switch makes an older
   * one stop at its next await without touching any state.
   *
   * The busy lock covers only the engine change, not the kit load: the load runs like any kit
   * change (superseded by a newer load or switch). The kit and output pickers are locked only
   * when a native engine is involved; Standard → Standard (startup) keeps them usable.
   */
  async switchEngine(requested: AudioEngineMode, priorReason: string | null = null): Promise<void> {
    const token = ++this.switchToken;
    const stale = (): boolean => token !== this.switchToken;
    const { web, native } = this.deps;
    this.setBusy(true, !(requested === 'standard' && this.mode === 'standard'));
    this.uncommitted = true;
    this.deps.resetLatency();
    try {
      const webDevices = await web.listOutputDevices().catch(() => []);
      if (stale()) return;
      // Native engines open the device by name.
      const deviceName = translateDeviceId(this.deps.values().outputDeviceId, 'native', webDevices);
      // Close Chromium's stream first: Ultra low needs the device to itself.
      if (requested !== 'standard') await web.release();
      if (stale()) return;
      const { mode, reason } = await activateMode(requested, async (m) => {
        if (stale()) throw new CancelledError('Engine start superseded');
        if (m === 'standard') return;
        const status = native ? this.deps.nativeStatus() : 'missing';
        if (status === 'unsupported') throw new NativeEngineError('unsupported', 'Windows only');
        if (!native || status !== 'ready') throw new NativeEngineError('missing', 'Native engine not built');
        await native.start(NATIVE_MODE_FOR[m], deviceName);
      });
      if (stale()) return;
      if (mode === 'standard') {
        await native?.release();
        if (stale()) return;
        web.acquire();
      }

      // Commit.
      this.current = mode === 'standard' ? web : native!;
      this.mode = mode;
      this.failureHandled = false;
      this.uncommitted = false;
      const ui = this.deps.ui();
      ui?.setActiveEngine(mode, reason ?? priorReason, mode === 'ultra' ? native?.openedDevice() ?? null : null);

      const values = this.deps.values();
      const deviceId = mode === 'standard' ? translateDeviceId(values.outputDeviceId, 'web', webDevices) : deviceName;
      if (deviceId !== values.outputDeviceId) this.deps.updateValues({ outputDeviceId: deviceId });
      void ui?.setOutputDeviceId(deviceId);
      if (mode === 'standard' && deviceId) {
        await this.setOutputDevice(deviceId);
        if (stale()) return;
      }
      this.applyVolumes();
      this.deps.resetLatency();
      this.setBusy(false);

      // Outside the lock: a kit change or another switch may supersede it.
      const kitId = this.deps.values().kitId;
      if (kitId && this.current.currentKitId() !== kitId) await this.loadKit(kitId);
      else ui?.setCredits(this.current.currentCredits());
    } catch (error) {
      if (!stale() && !(error instanceof CancelledError)) this.deps.ui()?.setError(messageOf(error));
    } finally {
      if (!stale()) {
        this.uncommitted = false;
        if (this.busy) this.setBusy(false);
      }
    }
  }

  /** A native mode failed while in use (device lost, crash, hang): fall back once and say why. */
  onNativeFailure(failure: NativeFailure, detail = '', device: string | null = null): void {
    if (this.mode === 'standard' || this.failureHandled) return;
    this.failureHandled = true;
    const next = fallbackFor(this.mode, failure);
    void this.switchEngine(next, failureReason(this.mode, failure, detail, next, device));
  }

  /** Sends the current volumes to the active engine. */
  applyVolumes(): void {
    const { master, pieces } = this.deps.values();
    this.current.setMasterVolume(master);
    for (const { id } of DRUM_PIECES) this.current.setPieceVolume(id, pieces[id] ?? 1);
  }

  /** Output device picked in Sound settings (ids are per engine; native ids are names). */
  async setOutputDevice(deviceId: string | null): Promise<void> {
    try {
      await this.current.setOutputDevice(deviceId);
      this.deps.ui()?.setError(null);
    } catch (error) {
      if (error instanceof NativeEngineError && this.mode !== 'standard') {
        this.onNativeFailure(error.failure, error.message, error.device ?? null);
      } else {
        this.deps.ui()?.setError('Could not switch to that output device; using the system default.');
      }
    }
    // The readout must reflect the new device, not the previous one.
    this.deps.resetLatency();
  }

  /** The kit picker changed. During a switch the new engine loads it once it is committed. */
  async changeKit(kitId: string): Promise<void> {
    if (this.uncommitted) return;
    await this.loadKit(kitId);
  }

  private async loadKit(kitId: string): Promise<void> {
    const token = ++this.kitToken;
    const current = (): boolean => token === this.kitToken;
    const engine = this.current;
    const ui = (): ControllerUi | null => this.deps.ui();
    ui()?.setError(null);
    ui()?.setLoading({ loaded: 0, total: 0 });
    try {
      await engine.loadKit(kitId, (p) => {
        if (current()) ui()?.setLoading(p);
      });
      if (!current()) return;
      ui()?.setLoading(null);
      ui()?.setCredits(engine.currentCredits());
    } catch (error) {
      if (!current() || error instanceof CancelledError) return;
      ui()?.setLoading(null);
      if (error instanceof NativeEngineError && engine === this.current && this.mode !== 'standard') {
        this.onNativeFailure(error.failure, error.message, error.device ?? null);
        return;
      }
      ui()?.setError(messageOf(error));
    }
  }
}
