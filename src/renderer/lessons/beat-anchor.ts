import type { BeatPosition } from '../metronome/click-samples';

// Turns polled metronome positions (as heard) into beat times on the performance.now() clock, the clock hits are stamped with.
// Beat 0 is the first beat after the metronome started; the poll with the shortest round trip gives the best estimate.
// The count is the one nearest the start time that agrees with the beat in the bar, so even an output delay of more than
// half a beat can't shift it.
export class BeatAnchor {
  private zero: number | null = null;
  private bestTrip = Infinity;

  constructor(private readonly startedAt: number, private readonly beatMs: number, private readonly beatsPerBar = 4) {}

  add(sentAt: number, receivedAt: number, p: BeatPosition): void {
    const trip = receivedAt - sentAt;
    if (trip >= this.bestTrip) return;
    const beatAt = (sentAt + receivedAt) / 2 - p.msSinceBeat;
    const n = this.beatsPerBar;
    const guess = (beatAt - this.startedAt) / this.beatMs;
    const k = p.barBeat + n * Math.round((guess - p.barBeat) / n);
    this.zero = beatAt - k * this.beatMs;
    this.bestTrip = trip;
  }

  beatTime(beat: number): number | null {
    return this.zero === null ? null : this.zero + beat * this.beatMs;
  }
}
