import { clamp, isObj, num } from '../../shared/parse';

export const METERS = ['2/4', '3/4', '4/4', '5/4', '6/8', '7/8'] as const;
export type Meter = (typeof METERS)[number];

export const CLICK_SOUNDS = ['click', 'woodblock', 'cowbell', 'beep', 'kit-hihat'] as const;
export type ClickSound = (typeof CLICK_SOUNDS)[number];

export interface MetronomeSettings {
  bpm: number;
  meter: Meter;
  sound: ClickSound;
  volume: number;
}

export const BPM_MIN = 30;
export const BPM_MAX = 300;
export const DEFAULT_METRONOME: MetronomeSettings = { bpm: 100, meter: '4/4', sound: 'woodblock', volume: 0.8 };

export const beatsPerBar = (meter: Meter): number => Number(meter.split('/')[0]);

export const clampBpm = (v: number): number => clamp(Math.round(v), BPM_MIN, BPM_MAX);

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;

export function parseMetronomeSettings(v: unknown): MetronomeSettings {
  const o = isObj(v) ? v : {};
  const d = DEFAULT_METRONOME;
  return {
    bpm: typeof o.bpm === 'number' && Number.isFinite(o.bpm) ? clampBpm(o.bpm) : d.bpm,
    meter: oneOf(METERS, o.meter, d.meter),
    sound: oneOf(CLICK_SOUNDS, o.sound, d.sound),
    volume: num(o.volume, { min: 0, max: 1 }, d.volume),
  };
}
