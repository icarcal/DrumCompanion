import type { BeatPosition } from '../metronome/click-samples';

// Turns polled metronome positions (as heard) into beat times on the performance.now() clock, the clock hits are stamped with.
// Beat 0 is the first beat after the metronome started; the poll with the shortest round trip gives the best estimate.
export class BeatAnchor {
  private zero: number | null = null;
  private bestTrip = Infinity;

  constructor(private readonly startedAt: number, private readonly beatMs: number) {}

  add(sentAt: number, receivedAt: number, p: BeatPosition): void {
    const trip = receivedAt - sentAt;
    if (trip >= this.bestTrip) return;
    const beatAt = (sentAt + receivedAt) / 2 - p.msSinceBeat;
    const k = Math.round((beatAt - this.startedAt) / this.beatMs);
    this.zero = beatAt - k * this.beatMs;
    this.bestTrip = trip;
  }

  beatTime(beat: number): number | null {
    return this.zero === null ? null : this.zero + beat * this.beatMs;
  }
}
