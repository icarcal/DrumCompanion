import { LatencyMeter } from '../audio/latency';
import { LatencyChip } from './latency-chip';

export class LatencyReadout {
  private readonly meter = new LatencyMeter();
  private readonly chip: LatencyChip;
  private frame = 0;

  constructor(host: HTMLElement) {
    this.chip = new LatencyChip(host);
  }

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
