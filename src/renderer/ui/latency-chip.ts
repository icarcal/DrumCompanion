import { latencyRating, type LatencyEstimate } from '../audio/latency';
import { t } from '../i18n/i18n';

const PLACEHOLDER_TITLE = t('Latency. Hit a pad to measure the delay from pad to sound.');

export class LatencyChip {
  private readonly root: HTMLElement;
  private readonly value: HTMLElement;

  constructor(host: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'latency-chip';
    const label = document.createElement('span');
    label.className = 'latency-label';
    label.textContent = t('Latency');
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
      t('Pad to sound: about {ms} ms', { ms: r(estimate.totalMs) }),
      t('Audio output: {ms} ms', { ms: r(estimate.outputMs) }),
      t('App: {ms} ms', { ms: r(estimate.processingMs) }),
      t('Drum module and USB: about {ms} ms (estimated)', { ms: r(estimate.moduleMs) }),
      t('Bluetooth headphones add 100-200 ms that the app cannot see: use wired headphones.'),
    ].join('\n');
  }
}
