import { latencyRating, type LatencyEstimate } from '../audio/latency';

const PLACEHOLDER_TITLE = 'Latency. Hit a pad to measure the delay from pad to sound.';

/** Toolbar chip showing the live pad-to-sound latency estimate, with a breakdown on hover. */
export class LatencyChip {
  private readonly root: HTMLElement;
  private readonly value: HTMLElement;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'latency-chip';
    const label = document.createElement('span');
    label.className = 'latency-label';
    label.textContent = 'Latency';
    this.value = document.createElement('span');
    this.value.className = 'latency-value';
    this.root.append(label, this.value);
    host.appendChild(this.root);
    this.show(null);
  }

  get element(): HTMLElement {
    return this.root;
  }

  show(estimate: LatencyEstimate | null): void {
    if (!estimate) {
      this.value.textContent = '-- ms';
      this.root.dataset.rating = 'none';
      this.root.title = PLACEHOLDER_TITLE;
      return;
    }
    const r = Math.round;
    this.value.textContent = `${r(estimate.totalMs)} ms`;
    this.root.dataset.rating = latencyRating(estimate.totalMs);
    this.root.title = [
      `Pad to sound: about ${r(estimate.totalMs)} ms`,
      `Audio output: ${r(estimate.outputMs)} ms`,
      `App: ${r(estimate.processingMs)} ms`,
      `Drum module and USB: about ${r(estimate.moduleMs)} ms (estimated)`,
      'Bluetooth headphones add 100-200 ms that the app cannot see: use wired headphones.',
    ].join('\n');
  }
}
