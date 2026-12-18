/**
 * AudioEngine backed by the native sidecar (WASAPI shared or exclusive) via the preload bridge.
 * Sample choice, gain and choke rules come from the shared sampler; the sidecar mixes, caps
 * voices per voice key and fades. play() stays synchronous: one IPC message, no await.
 */
import type { DrumPieceId } from '../drums/drum-types';
import type { PadHit } from '../pads/pad-types';
import type { NativeDevice, NativeEvent, NativeMode, NativeOpened, NativeStats } from '../../main/native-audio';
import type { AudioEngine, LoadProgress, OutputDevice } from './audio-engine';
import { KitDefinition, SoundKey, createRoundRobin } from './kit-model';
import { fetchKitDefinition, planHit } from './sampler';

export type { NativeMode, NativeOpened } from '../../main/native-audio';
export type NativeBridgeEvent = NativeEvent;

/**
 * missing: not built; open-failed: the device refused (or the engine said error); crashed: the
 * sidecar died; timeout: it did not answer in time; stopped: the device was lost; unsupported: not Windows.
 */
export type NativeFailure = 'missing' | 'unsupported' | 'open-failed' | 'crashed' | 'timeout' | 'stopped';

export class NativeEngineError extends Error {
  /** device: the device name that was tried, when known (null = system default). */
  constructor(readonly failure: NativeFailure, message: string, readonly device?: string | null) {
    super(message);
    this.name = 'NativeEngineError';
  }
}

export interface NativeBridge {
  available(): Promise<boolean>;
  devices(): Promise<NativeDevice[]>;
  open(mode: NativeMode, deviceName: string | null): Promise<NativeOpened>;
  load(sampleId: number, kitUrl: string): Promise<number>;
  unloadAll(): Promise<void>;
  stats(): Promise<NativeStats>;
  shutdown(): Promise<void>;
  /** chokeGroup >= 0 fades that group first (hi-hat), in the same message; -1 = none. */
  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup: number): void;
  master(gain: number): void;
  onEvent(cb: (e: NativeBridgeEvent) => void): () => void;
}

type IpcResult<T> = { ok: true; value: T } | { ok: false; code: string; error: string };

/** What preload exposes as window.nativeAudio. */
export interface NativeIpcApi {
  /** process.platform of the app; the native engine is Windows-only. */
  platform?: string;
  available(): Promise<boolean>;
  devices(): Promise<IpcResult<NativeDevice[]>>;
  open(mode: NativeMode, deviceName: string | null): Promise<IpcResult<NativeOpened>>;
  load(sampleId: number, url: string): Promise<IpcResult<number>>;
  unloadAll(): Promise<IpcResult<number>>;
  stats(): Promise<IpcResult<NativeStats>>;
  shutdown(): Promise<IpcResult<void>>;
  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup: number): void;
  master(gain: number): void;
  onEvent(cb: (event: NativeBridgeEvent) => void): () => void;
}

declare global {
  interface Window {
    /** Missing outside Electron (tests). */
    nativeAudio?: NativeIpcApi;
  }
}

const FAILURE_FOR_CODE: Record<string, NativeFailure> = {
  missing: 'missing',
  crashed: 'crashed',
  timeout: 'timeout',
};

async function unwrap<T>(p: Promise<IpcResult<T>>): Promise<T> {
  const r = await p;
  if (r.ok === true) return (r as { value: T }).value;
  const f = r as { code: string; error: string };
  throw new NativeEngineError(FAILURE_FOR_CODE[f.code] ?? 'open-failed', f.error);
}

export function createIpcBridge(api: NativeIpcApi): NativeBridge {
  return {
    available: () => api.available(),
    devices: () => unwrap(api.devices()),
    open: (mode, deviceName) => unwrap(api.open(mode, deviceName)),
    load: (id, url) => unwrap(api.load(id, url)),
    unloadAll: async () => {
      await unwrap(api.unloadAll());
    },
    stats: () => unwrap(api.stats()),
    shutdown: async () => {
      await unwrap(api.shutdown());
    },
    play: (id, gain, group, key, chokeGroup) => api.play(id, gain, group, key, chokeGroup),
    master: (gain) => api.master(gain),
    onEvent: (cb) => api.onEvent(cb),
  };
}

/** Allowance for the device and driver on top of the engine's own buffer. */
export const NATIVE_DEVICE_ALLOWANCE_MS = 3;
/** The engine's sample id range is 0..16383. */
const MAX_SAMPLES = 16384;
const SUPERSEDED = 'Kit load superseded';
/**
 * When the Windows default output changes, the engine (open on the default device) sends
 * stopped → rerouted → started. Only a stop without a start within this window is a lost device.
 */
export const STOP_GRACE_MS = 1500;

export class NativeAudioEngine implements AudioEngine {
  private mode: NativeMode | null = null;
  private opened: NativeOpened | null = null;
  private active = false;
  private masterVolume = 1;
  private pieceVolume = new Map<DrumPieceId, number>();
  private kit: KitDefinition | null = null;
  private sampleIds = new Map<string, number>();
  private voiceKeys = new Map<SoundKey, number>();
  private rr = createRoundRobin();
  private loadSeq = 0;
  private unsubscribe: (() => void) | null = null;
  private failureCb: ((failure: NativeFailure) => void) | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private deviceChangeCb: (() => void) | null = null;
  /** Bumped by every start and release: a start that finishes after a newer one is ignored. */
  private gen = 0;

  constructor(
    private readonly bridge: NativeBridge,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
    private readonly platform = 'win32',
  ) {}

  /** The native engine is WASAPI: Windows only. */
  supported(): boolean {
    return this.platform === 'win32';
  }

  /** Opens the device (closing any open one first). Throws NativeEngineError on failure. */
  async start(mode: NativeMode, deviceName: string | null): Promise<NativeOpened> {
    if (!this.unsubscribe) this.unsubscribe = this.bridge.onEvent((e) => this.onEvent(e));
    const gen = ++this.gen;
    this.active = true;
    this.cancelStopCheck();
    this.opened = null;
    this.mode = null;
    let opened: NativeOpened;
    try {
      opened = await this.bridge.open(mode, deviceName);
    } catch (e) {
      const failure = e instanceof NativeEngineError ? e.failure : 'open-failed';
      throw new NativeEngineError(failure, e instanceof Error ? e.message : String(e), deviceName);
    }
    if (gen !== this.gen) throw new Error('Engine start superseded');
    this.mode = mode;
    this.opened = opened;
    // A master sent before the sidecar was running was dropped; send it again.
    this.bridge.master(this.masterVolume);
    return opened;
  }

  /** Whether drum-engine.exe is there (false outside Windows or when not built). */
  available(): Promise<boolean> {
    return this.bridge.available().catch(() => false);
  }

  activeMode(): NativeMode | null {
    return this.mode;
  }

  /** The device the engine actually opened (null when closed). */
  openedDevice(): string | null {
    return this.opened?.device ?? null;
  }

  onFailure(cb: (failure: NativeFailure) => void): void {
    this.failureCb = cb;
  }

  /** The device was rerouted or restarted: the latency readout should start over. */
  onDeviceChange(cb: () => void): void {
    this.deviceChangeCb = cb;
  }

  /** Quits the sidecar: frees its sample memory and releases the device. */
  async release(): Promise<void> {
    this.gen++;
    this.active = false;
    this.cancelStopCheck();
    this.loadSeq++;
    this.kit = null;
    this.sampleIds = new Map();
    this.opened = null;
    this.mode = null;
    await this.bridge.shutdown().catch(() => {});
  }

  private cancelStopCheck(): void {
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
  }

  /** The buffer size may change when the device is rerouted or restarted. */
  private refreshLatency(): void {
    void this.bridge
      .stats()
      .then((s) => {
        if (this.opened && typeof s.bufferMs === 'number' && Number.isFinite(s.bufferMs) && s.bufferMs > 0) {
          this.opened = { ...this.opened, bufferMs: s.bufferMs };
        }
      })
      .catch(() => {});
  }

  private onEvent(e: NativeBridgeEvent): void {
    if (!this.active) return;
    switch (e.type) {
      case 'rerouted':
        this.refreshLatency();
        this.deviceChangeCb?.();
        return;
      case 'stopped':
        // Not terminal yet: a default-device change sends started right after.
        if (this.stopTimer) return;
        this.stopTimer = setTimeout(() => {
          this.stopTimer = null;
          if (!this.active) return;
          this.opened = null;
          this.failureCb?.('stopped');
        }, STOP_GRACE_MS);
        return;
      case 'started':
        this.cancelStopCheck();
        // A master sent while the device was down was dropped.
        this.bridge.master(this.masterVolume);
        this.refreshLatency();
        this.deviceChangeCb?.();
        return;
      case 'exit':
        if (e.expected) return;
        this.cancelStopCheck();
        this.active = false;
        this.opened = null;
        this.mode = null;
        this.kit = null;
        this.sampleIds = new Map();
        this.loadSeq++;
        this.failureCb?.('crashed');
        return;
    }
  }

  outputLatencyMs(): number | null {
    return this.opened ? this.opened.bufferMs + NATIVE_DEVICE_ALLOWANCE_MS : null;
  }

  async setOutputDevice(deviceId: string | null): Promise<void> {
    const name = deviceId && deviceId !== 'default' ? deviceId : null;
    const mode = this.mode;
    if (!mode) return;
    try {
      await this.start(mode, name);
    } catch (e) {
      // Exclusive never retries on the default device: that would take over a device the user
      // did not choose. The NativeEngineError goes up and the app steps down to Low latency.
      if (name === null || mode === 'exclusive') throw e;
      // Shared: back to the default device; if even that fails, the error goes up for fallback.
      await this.start(mode, null);
      throw new Error(e instanceof Error ? e.message : String(e));
    }
  }

  async listOutputDevices(): Promise<OutputDevice[]> {
    // Not in use (before start, after release or a crash): asking would spawn an idle engine.
    if (!this.active) return [];
    const devices = await this.bridge.devices();
    return devices.map((d) => ({ id: d.name, label: d.name }));
  }

  currentKitId(): string | null {
    return this.kit?.id ?? null;
  }

  currentCredits(): string | null {
    return this.kit?.credits ?? null;
  }

  setMasterVolume(v: number): void {
    this.masterVolume = Math.min(1, Math.max(0, v));
    this.bridge.master(this.masterVolume);
  }

  setPieceVolume(piece: DrumPieceId, v: number): void {
    this.pieceVolume.set(piece, Math.min(1, Math.max(0, v)));
  }

  /**
   * Frees the previous kit in the engine, then loads samples one at a time (the engine decodes
   * serially anyway), reporting progress per sample. Silent until the whole kit is in.
   */
  async loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void> {
    const token = ++this.loadSeq;
    const current = (): boolean => token === this.loadSeq;
    const { kit, sampleUrl } = await fetchKitDefinition(this.fetchFn, kitId);
    if (!current()) throw new Error(SUPERSEDED);
    const total = kit.samplePaths.length;
    if (total > MAX_SAMPLES) throw new Error(`Kit has too many samples for the native engine (${total})`);
    this.kit = null;
    this.sampleIds = new Map();
    await this.bridge.unloadAll();
    const ids = new Map<string, number>();
    for (let i = 0; i < total; i++) {
      if (!current()) throw new Error(SUPERSEDED);
      const path = kit.samplePaths[i];
      try {
        await this.bridge.load(i, sampleUrl(path));
      } catch (e) {
        if (!current()) throw new Error(SUPERSEDED);
        const message = `Failed to load sample ${path}: ${e instanceof Error ? e.message : String(e)}`;
        // The engine died or hung: a native failure (fallback). A bad file is a kit error.
        if (e instanceof NativeEngineError && e.failure !== 'open-failed') throw new NativeEngineError(e.failure, message);
        throw new Error(message);
      }
      ids.set(path, i);
      onProgress?.({ loaded: i + 1, total });
    }
    if (!current()) throw new Error(SUPERSEDED);
    this.kit = kit;
    this.sampleIds = ids;
    this.voiceKeys = new Map([...kit.sounds.keys()].map((k, i) => [k, i]));
    this.rr = createRoundRobin();
  }

  play(hit: PadHit, velocity: number): void {
    const kit = this.kit;
    if (!kit || !this.opened) return;
    const plan = planHit(kit, hit, velocity, this.rr, this.pieceVolume.get(hit.piece) ?? 1);
    if (!plan) return;
    const id = this.sampleIds.get(plan.path);
    if (id === undefined) return;
    this.bridge.play(id, plan.gain, plan.chokedBy ?? -1, this.voiceKeys.get(plan.key) ?? 0, plan.chokeGroup ?? -1);
  }
}
