import type { DrumPieceId } from '../drums/drum-types';
import type { PadHit } from '../pads/pad-types';
import { CancelledError, messageOf } from '../../shared/errors';
import type {
  NativeDevice,
  NativeErrorCode,
  NativeEvent,
  NativeIpcApi,
  NativeMode,
  NativeOpened,
  NativeResult,
  NativeStats,
  NativeStatus,
} from '../../shared/ipc';
import { clamp } from '../../shared/parse';
import type { AudioEngine, LoadProgress, OutputDevice } from './audio-engine';
import { KitDefinition, SoundKey, createRoundRobin } from './kit-model';
import { fetchKitDefinition, planHit } from './sampler';
import { t } from '../i18n/i18n';

export type NativeFailure = 'missing' | 'unsupported' | 'open-failed' | 'crashed' | 'timeout' | 'stopped';

export class NativeEngineError extends Error {
  constructor(readonly failure: NativeFailure, message: string, readonly device?: string | null) {
    super(message);
    this.name = 'NativeEngineError';
  }
}

export interface NativeBridge {
  status(): Promise<NativeStatus>;
  devices(): Promise<NativeDevice[]>;
  open(mode: NativeMode, deviceName: string | null): Promise<NativeOpened>;
  load(sampleId: number, kitUrl: string): Promise<number>;
  unloadAll(): Promise<void>;
  stats(): Promise<NativeStats>;
  shutdown(): Promise<void>;
  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup: number): void;
  master(gain: number): void;
  metro(bpm: number, beats: number, accentId: number, beatId: number, accentGain: number, beatGain: number): void;
  metroStop(): void;
  onEvent(cb: (e: NativeEvent) => void): () => void;
}

const FAILURE_FOR_CODE: Partial<Record<NativeErrorCode, NativeFailure>> = {
  missing: 'missing',
  crashed: 'crashed',
  timeout: 'timeout',
};

async function unwrap<T>(p: Promise<NativeResult<T>>): Promise<T> {
  const r = await p;
  if (r.ok === true) return (r as { value: T }).value;
  const f = r as { code: NativeErrorCode; error: string };
  throw new NativeEngineError(FAILURE_FOR_CODE[f.code] ?? 'open-failed', f.error);
}

export function createIpcBridge(api: NativeIpcApi): NativeBridge {
  return {
    status: () => api.status(),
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
    metro: (bpm, beats, accentId, beatId, accentGain, beatGain) => api.metro(bpm, beats, accentId, beatId, accentGain, beatGain),
    metroStop: () => api.metroStop(),
    onEvent: (cb) => api.onEvent(cb),
  };
}

export const NATIVE_DEVICE_ALLOWANCE_MS = 3;
const MAX_SAMPLES = 16384;
const SUPERSEDED = 'Kit load superseded';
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
  private gen = 0;

  constructor(
    private readonly bridge: NativeBridge,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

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
      throw new NativeEngineError(failure, messageOf(e), deviceName);
    }
    if (gen !== this.gen) throw new CancelledError('Engine start superseded');
    this.mode = mode;
    this.opened = opened;
    this.bridge.master(this.masterVolume);
    return opened;
  }

  status(): Promise<NativeStatus> {
    return this.bridge.status().catch(() => 'missing' as const);
  }

  activeMode(): NativeMode | null {
    return this.mode;
  }

  openedDevice(): string | null {
    return this.opened?.device ?? null;
  }

  onFailure(cb: (failure: NativeFailure) => void): void {
    this.failureCb = cb;
  }

  onDeviceChange(cb: () => void): void {
    this.deviceChangeCb = cb;
  }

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

  private onEvent(e: NativeEvent): void {
    if (!this.active) return;
    switch (e.type) {
      case 'rerouted':
        this.refreshLatency();
        this.deviceChangeCb?.();
        return;
      case 'stopped':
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
      if (name === null || mode === 'exclusive') throw e;
      await this.start(mode, null);
      throw new Error(messageOf(e));
    }
  }

  async listOutputDevices(): Promise<OutputDevice[]> {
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
    this.masterVolume = clamp(v, 0, 1);
    this.bridge.master(this.masterVolume);
  }

  setPieceVolume(piece: DrumPieceId, v: number): void {
    this.pieceVolume.set(piece, clamp(v, 0, 1));
  }

  async loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void> {
    const token = ++this.loadSeq;
    const current = (): boolean => token === this.loadSeq;
    const { kit, sampleUrl } = await fetchKitDefinition(this.fetchFn, kitId);
    if (!current()) throw new CancelledError(SUPERSEDED);
    const total = kit.samplePaths.length;
    if (total > MAX_SAMPLES) throw new Error(t('Kit has too many samples for the native engine ({count})', { count: total }));
    this.kit = null;
    this.sampleIds = new Map();
    await this.bridge.unloadAll();
    const ids = new Map<string, number>();
    for (let i = 0; i < total; i++) {
      if (!current()) throw new CancelledError(SUPERSEDED);
      const path = kit.samplePaths[i];
      try {
        await this.bridge.load(i, sampleUrl(path));
      } catch (e) {
        if (!current()) throw new CancelledError(SUPERSEDED);
        const message = t('Failed to load sample {path}: {error}', { path, error: messageOf(e) });
        if (e instanceof NativeEngineError && e.failure !== 'open-failed') throw new NativeEngineError(e.failure, message);
        throw new Error(message);
      }
      ids.set(path, i);
      onProgress?.({ loaded: i + 1, total });
    }
    if (!current()) throw new CancelledError(SUPERSEDED);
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
