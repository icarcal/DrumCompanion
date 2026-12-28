import type { Language } from './language';

export const IPC = {
  saveSettings: 'save-settings',
  loadSettings: 'load-settings',
  listKits: 'list-kits',
  language: 'language',
  keepTime: 'keep-time',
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
    playAlong: 'native-audio:play-along',
    metro: 'native-audio:metro',
    metroStop: 'native-audio:metro-stop',
    event: 'native-audio:event',
  },
} as const;

export interface KitInfo {
  id: string;
  name: string;
  credits: string;
}

export interface ElectronApi {
  readonly platform?: string;
  readonly language?: Language;
  saveSettings(key: string, value: unknown): Promise<void>;
  loadSettings(key: string): Promise<unknown>;
  listKits(): Promise<KitInfo[]>;
  keepTime?(on: boolean): void;
}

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

export type NativeEvent =
  | { type: 'stopped' }
  | { type: 'started' }
  | { type: 'rerouted' }
  | { type: 'exit'; code: number | null; expected: boolean };

export type NativeErrorCode = 'missing' | 'crashed' | 'timeout' | 'failed';

export type NativeResult<T> = { ok: true; value: T } | { ok: false; code: NativeErrorCode; error: string };

export interface NativeIpcApi {
  status(): Promise<NativeStatus>;
  devices(): Promise<NativeResult<NativeDevice[]>>;
  open(mode: NativeMode, deviceName: string | null): Promise<NativeResult<NativeOpened>>;
  load(sampleId: number, url: string): Promise<NativeResult<number>>;
  unloadAll(): Promise<NativeResult<number>>;
  stats(): Promise<NativeResult<NativeStats>>;
  shutdown(): Promise<NativeResult<void>>;
  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup: number): void;
  master(gain: number): void;
  playAlong(on: boolean): void;
  metro(bpm: number, beats: number, accentId: number, beatId: number, accentGain: number, beatGain: number): void;
  metroStop(): void;
  onEvent(cb: (event: NativeEvent) => void): () => void;
}

declare global {
  interface Window {
    electronAPI: ElectronApi;
    nativeAudio?: NativeIpcApi;
  }
}
