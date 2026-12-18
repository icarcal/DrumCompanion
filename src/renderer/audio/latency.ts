/**
 * Live estimate of the pad-to-ear delay.
 *
 * Measured: the app's own time from MIDI arrival to starting the sound, and the audio output
 * latency the browser reports. Not measurable from here: the drum module's pad scanning and USB
 * transfer (covered by a fixed allowance), and Bluetooth headphones (invisible to the app).
 */
export const MODULE_ALLOWANCE_MS = 3;
const WINDOW = 16;

export interface LatencyEstimate {
  moduleMs: number;
  processingMs: number;
  outputMs: number;
  totalMs: number;
}

export type LatencyRating = 'good' | 'ok' | 'slow';

export function latencyRating(totalMs: number): LatencyRating {
  if (totalMs <= 20) return 'good';
  if (totalMs <= 35) return 'ok';
  return 'slow';
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export class LatencyMeter {
  private processing: number[] = [];
  private output: number[] = [];
  private hits = 0;

  /** Call once per hit: processing = ms from MIDI arrival to play(); output = audio output latency in ms. */
  record(processingMs: number, outputMs: number | null): void {
    this.hits++;
    if (Number.isFinite(processingMs) && processingMs >= 0) push(this.processing, processingMs);
    if (outputMs !== null && Number.isFinite(outputMs) && outputMs >= 0) push(this.output, outputMs);
  }

  estimate(): LatencyEstimate | null {
    if (this.hits === 0) return null;
    const processingMs = median(this.processing);
    const outputMs = median(this.output);
    return { moduleMs: MODULE_ALLOWANCE_MS, processingMs, outputMs, totalMs: MODULE_ALLOWANCE_MS + processingMs + outputMs };
  }

  reset(): void {
    this.processing = [];
    this.output = [];
    this.hits = 0;
  }
}

function push(list: number[], value: number): void {
  list.push(value);
  if (list.length > WINDOW) list.shift();
}
