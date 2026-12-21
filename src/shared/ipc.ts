/** The contract between main, preload and renderer: channel names and what crosses them. Used by all three. */

export const IPC = {
  saveSettings: 'save-settings',
  loadSettings: 'load-settings',
  listKits: 'list-kits',
  native: {
    status: 'native-audio:status',
    devices: 'native-audio:devices',
    open: 'native-audio:open',
    load: 'native-audio:load',
    unloadAll: 'native-audio:unload-all',
    stats: 'native-audio:stats',
    shutdown: 'native-audio:shutdown',
    play: 'native-audio:play',
    master: 'native-audio:master',
    event: 'native-audio:event',
  },
} as const;

export interface KitInfo {
  id: string;
  name: string;
  credits: string;
}

/** What preload exposes as window.electronAPI. */
export interface ElectronApi {
  saveSettings(key: string, value: unknown): Promise<void>;
  loadSettings(key: string): Promise<unknown>;
  listKits(): Promise<KitInfo[]>;
}

/** ready: drum-engine.exe is there; missing: not built; unsupported: not Windows. */
export type NativeStatus = 'ready' | 'missing' | 'unsupported';
export type NativeMode = 'shared' | 'exclusive';

export interface NativeDevice {
  index: number;
  name: string;
  isDefault: boolean;
}

export interface NativeOpened {
  mode: NativeMode;
  device: string;
  periodFrames: number;
  periods: number;
  sampleRate: number;
  bufferMs: number;
}

export type NativeStats = Record<string, unknown> & Partial<Pick<NativeOpened, 'bufferMs' | 'periodFrames' | 'periods' | 'sampleRate'>>;

/** `exit` is expected after shutdown(), otherwise a crash. */
export type NativeEvent =
  | { type: 'stopped' }
  | { type: 'started' }
  | { type: 'rerouted' }
  | { type: 'exit'; code: number | null; expected: boolean };

/** missing: exe not found; crashed: the process died; timeout: no reply in time; failed: engine said error. */
export type NativeErrorCode = 'missing' | 'crashed' | 'timeout' | 'failed';

/** Invoke results travel as plain objects so the renderer keeps the failure kind (Electron rewrites thrown errors). */
export type NativeResult<T> = { ok: true; value: T } | { ok: false; code: NativeErrorCode; error: string };

/** What preload exposes as window.nativeAudio. play and master are fire-and-forget (the hot path). */
export interface NativeIpcApi {
  status(): Promise<NativeStatus>;
  devices(): Promise<NativeResult<NativeDevice[]>>;
  open(mode: NativeMode, deviceName: string | null): Promise<NativeResult<NativeOpened>>;
  load(sampleId: number, url: string): Promise<NativeResult<number>>;
  unloadAll(): Promise<NativeResult<number>>;
  stats(): Promise<NativeResult<NativeStats>>;
  shutdown(): Promise<NativeResult<void>>;
  /** chokeGroup >= 0 fades that group first (hi-hat), in the same message; -1 = none. */
  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup: number): void;
  master(gain: number): void;
  onEvent(cb: (event: NativeEvent) => void): () => void;
}

declare global {
  interface Window {
    electronAPI: ElectronApi;
    /** Missing outside Electron (tests). */
    nativeAudio?: NativeIpcApi;
  }
}
