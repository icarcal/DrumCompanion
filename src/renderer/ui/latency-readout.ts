import { LatencyMeter } from '../audio/latency';
import { LatencyChip } from './latency-chip';

/** The live pad-to-sound readout in the toolbar: measures each hit, redraws at most once per frame. */
export class LatencyReadout {
  private readonly meter = new LatencyMeter();
  private readonly chip: LatencyChip;
  private frame = 0;

  constructor(host: HTMLElement) {
    this.chip = new LatencyChip(host);
  }

  /** Call right after starting the sound. midiTimestamp is on the performance.now() clock. */
  record(midiTimestamp: number, outputMs: number | null): void {
    this.meter.record(performance.now() - midiTimestamp, outputMs);
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.chip.show(this.meter.estimate());
    });
  }

  reset(): void {
    this.meter.reset();
    this.chip.show(null);
  }
}
