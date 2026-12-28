import type { AudioEngine, LoadProgress } from './audio-engine';
import type { SoundSettingsValues } from '../ui/sound-settings';
import { CancelledError, messageOf } from '../../shared/errors';
import type { NativeMode, NativeStatus } from '../../shared/ipc';
import { DRUM_PIECES } from '../drums/drum-map';
import { NativeEngineError, NativeFailure } from './native-audio-engine';
import { AudioEngineMode, NATIVE_MODE_FOR, activateMode, failureReason, fallbackFor, translateDeviceId } from './engine-switch';
import { t } from '../i18n/i18n';

export interface ControllerUi {
  setEngineBusy(busy: boolean, lockPickers: boolean): void;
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
  updateValues(patch: Partial<SoundSettingsValues>): void;
  resetLatency(): void;
}

export class EngineController {
  private current: AudioEngine;
  private mode: AudioEngineMode = 'standard';
  private switchToken = 0;
  private kitToken = 0;
  private failureHandled = false;
  private busy = false;
  private uncommitted = false;
  private readonly busyCbs: (() => void)[] = [];
  private readonly readyCbs: (() => void)[] = [];
  private readonly failedCbs: (() => void)[] = [];
  private readonly outputCbs: (() => void)[] = [];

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

  // For the metronome: busy before the engine or kit changes, ready after, failed when the native engine fails.
  onAudioBusy(cb: () => void): void {
    this.busyCbs.push(cb);
  }

  // Any output device change, in every mode: the delay from the engine to the ears changes with it.
  onOutputChange(cb: () => void): void {
    this.outputCbs.push(cb);
  }

  onAudioReady(cb: () => void): void {
    this.readyCbs.push(cb);
  }

  onAudioFailed(cb: () => void): void {
    this.failedCbs.push(cb);
  }

  private notify(cbs: (() => void)[]): void {
    for (const cb of cbs) cb();
  }

  private setBusy(busy: boolean, lockPickers = false): void {
    this.busy = busy;
    this.deps.ui()?.setEngineBusy(busy, busy && lockPickers);
  }

  async switchEngine(requested: AudioEngineMode, priorReason: string | null = null): Promise<void> {
    const token = ++this.switchToken;
    const stale = (): boolean => token !== this.switchToken;
    const { web, native } = this.deps;
    this.notify(this.busyCbs);
    this.setBusy(true, !(requested === 'standard' && this.mode === 'standard'));
    this.uncommitted = true;
    this.deps.resetLatency();
    try {
      const webDevices = await web.listOutputDevices().catch(() => []);
      if (stale()) return;
      const deviceName = translateDeviceId(this.deps.values().outputDeviceId, 'native', webDevices);
      if (requested !== 'standard') await web.release();
      if (stale()) return;
      const { mode, reason } = await activateMode(requested, async (m) => {
        if (stale()) throw new CancelledError('Engine start superseded');
        if (m === 'standard') return;
        const status = native ? this.deps.nativeStatus() : 'missing';
        if (status === 'unsupported') throw new NativeEngineError('unsupported', 'Unsupported system');
        if (!native || status !== 'ready') throw new NativeEngineError('missing', 'Native engine not built');
        await native.start(NATIVE_MODE_FOR[m], deviceName);
      });
      if (stale()) return;
      if (mode === 'standard') {
        await native?.release();
        if (stale()) return;
        web.acquire();
      }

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

      const kitId = this.deps.values().kitId;
      if (kitId && this.current.currentKitId() !== kitId) await this.loadKit(kitId);
      else {
        ui?.setCredits(this.current.currentCredits());
        this.notify(this.readyCbs);
      }
    } catch (error) {
      if (!stale() && !(error instanceof CancelledError)) this.deps.ui()?.setError(messageOf(error));
    } finally {
      if (!stale()) {
        this.uncommitted = false;
        if (this.busy) this.setBusy(false);
      }
    }
  }

  onNativeFailure(failure: NativeFailure, detail = '', device: string | null = null): void {
    if (this.mode === 'standard' || this.failureHandled) return;
    this.failureHandled = true;
    this.notify(this.failedCbs);
    const next = fallbackFor(this.mode, failure);
    void this.switchEngine(next, failureReason(this.mode, failure, detail, next, device));
  }

  applyVolumes(): void {
    const { master, playAlong, pieces } = this.deps.values();
    this.current.setMasterVolume(master);
    this.current.setPlayAlong(playAlong);
    for (const { id } of DRUM_PIECES) this.current.setPieceVolume(id, pieces[id] ?? 1);
  }

  async setOutputDevice(deviceId: string | null): Promise<void> {
    // The native engine reopens its device, which stops its metronome; Web Audio keeps its context and clock.
    const reopens = this.mode !== 'standard';
    this.notify(this.outputCbs);
    if (reopens) this.notify(this.busyCbs);
    try {
      await this.current.setOutputDevice(deviceId);
      this.deps.ui()?.setError(null);
      if (reopens) this.notify(this.readyCbs);
    } catch (error) {
      if (error instanceof NativeEngineError && this.mode !== 'standard') {
        this.onNativeFailure(error.failure, error.message, error.device ?? null);
      } else {
        this.deps.ui()?.setError(t('Could not switch to that output device; using the system default.'));
        if (reopens) this.notify(this.readyCbs);
      }
    }
    this.deps.resetLatency();
  }

  async changeKit(kitId: string): Promise<void> {
    if (this.uncommitted) return;
    await this.loadKit(kitId);
  }

  private async loadKit(kitId: string): Promise<void> {
    const token = ++this.kitToken;
    const current = (): boolean => token === this.kitToken;
    const engine = this.current;
    const ui = (): ControllerUi | null => this.deps.ui();
    this.notify(this.busyCbs);
    ui()?.setError(null);
    ui()?.setLoading({ loaded: 0, total: 0 });
    try {
      await engine.loadKit(kitId, (p) => {
        if (current()) ui()?.setLoading(p);
      });
      if (!current()) return;
      ui()?.setLoading(null);
      ui()?.setCredits(engine.currentCredits());
      if (engine === this.current) this.notify(this.readyCbs);
    } catch (error) {
      if (!current() || error instanceof CancelledError) return;
      ui()?.setLoading(null);
      if (error instanceof NativeEngineError && engine === this.current && this.mode !== 'standard') {
        this.onNativeFailure(error.failure, error.message, error.device ?? null);
        return;
      }
      ui()?.setError(messageOf(error));
      if (engine === this.current) this.notify(this.readyCbs);
    }
  }
}
