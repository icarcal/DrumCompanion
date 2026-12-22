import type { KitDefinition } from '../audio/kit-model';
import type { ClickSound } from './metronome-settings';

export interface ClickPlan {
  bpm: number;
  beatsPerBar: number;
  sound: ClickSound;
  volume: number;
}

export interface BeatPosition {
  barBeat: number;
  msSinceBeat: number;
}

export type BuiltInClick = Exclude<ClickSound, 'kit-hihat'>;

// The kit hi-hat has no accent sample: beat 1 is the same sound, louder.
export const ACCENT_GAIN = 1;
export const BEAT_GAIN = 0.6;

const BUILT_IN: BuiltInClick[] = ['click', 'woodblock', 'cowbell', 'beep'];

export const clickUrls = (sound: BuiltInClick): { accent: string; beat: string } => ({
  accent: `click://${sound}-accent.wav`,
  beat: `click://${sound}.wav`,
});

export const ALL_CLICK_URLS: string[] = BUILT_IN.flatMap((s) => [clickUrls(s).accent, clickUrls(s).beat]);

// The native engine keeps the click sounds in the last 8 sample slots; kits get the rest.
export const NATIVE_KIT_SAMPLE_LIMIT = 16376;
export const NATIVE_CLICK_IDS = Object.fromEntries(
  BUILT_IN.map((s, i) => [s, { accent: NATIVE_KIT_SAMPLE_LIMIT + 2 * i, beat: NATIVE_KIT_SAMPLE_LIMIT + 2 * i + 1 }]),
) as Record<BuiltInClick, { accent: number; beat: number }>;

const HIHAT_VELOCITY = 100;

export function kitHihatPath(kit: KitDefinition | null): string | null {
  const layers = kit?.sounds.get('hihat-closed:head')?.layers ?? [];
  const layer = layers.find((l) => HIHAT_VELOCITY >= l.lovel && HIHAT_VELOCITY <= l.hivel) ?? layers[layers.length - 1];
  return layer?.samples[0] ?? null;
}
