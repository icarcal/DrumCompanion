import { clampBpm } from './metronome-settings';

const TAPS_NEEDED = 4;
const RESET_AFTER_MS = 2000;

export class TapTempo {
  private taps: number[] = [];

  // Returns the tempo once 4 taps in a row have come in, from the average gap of the last 4.
  tap(nowMs: number): number | null {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && nowMs - last > RESET_AFTER_MS) this.taps = [];
    this.taps = [...this.taps, nowMs].slice(-TAPS_NEEDED);
    if (this.taps.length < TAPS_NEEDED) return null;
    const avg = (this.taps[TAPS_NEEDED - 1] - this.taps[0]) / (TAPS_NEEDED - 1);
    return clampBpm(60000 / avg);
  }
}
