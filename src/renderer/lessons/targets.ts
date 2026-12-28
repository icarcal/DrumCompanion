import { BEATS_PER_BAR, COUNT_IN_BEATS, Hand, Rudiment, TRY_BARS } from './rudiments';

// One note to play in a try. `beat` counts from the count-in downbeat, so graded notes start at beat 4.
export interface Target {
  index: number;
  beat: number;
  time: number;
  hand: Hand;
  accent: boolean;
  grace: 0 | 1 | 2;
}

// The pattern repeats to fill the graded bars, after the count-in bar.
export function buildTargets(r: Rudiment, beatTime: (beat: number) => number): Target[] {
  const targets: Target[] = [];
  const repeats = (TRY_BARS * BEATS_PER_BAR) / r.beats;
  for (let k = 0; k < repeats; k++) {
    for (const n of r.notes) {
      const beat = COUNT_IN_BEATS + k * r.beats + n.at;
      targets.push({ index: targets.length, beat, time: beatTime(beat), hand: n.hand, accent: n.accent === true, grace: n.grace ?? 0 });
    }
  }
  return targets;
}
