import { LatencyChip } from '../latency-chip';
import { MODULE_ALLOWANCE_MS } from '../../audio/latency';

describe('LatencyChip', () => {
  let host: HTMLElement;
  let chip: LatencyChip;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    chip = new LatencyChip(host);
  });

  afterEach(() => host.remove());

  const root = () => host.querySelector('.latency-chip') as HTMLElement;

  it('shows a placeholder until the first hit', () => {
    expect(root().querySelector('.latency-value')!.textContent).toBe('-- ms');
    expect(root().dataset.rating).toBe('none');
    expect(root().title).toContain('Hit a pad');
  });

  it('shows the rounded total, a rating and a breakdown tooltip', () => {
    chip.show({ moduleMs: MODULE_ALLOWANCE_MS, processingMs: 0.6, outputMs: 20.2, totalMs: MODULE_ALLOWANCE_MS + 20.8 });
    expect(root().querySelector('.latency-value')!.textContent).toBe(`${Math.round(MODULE_ALLOWANCE_MS + 20.8)} ms`);
    expect(root().dataset.rating).toBe('ok');
    expect(root().title).toContain('Audio output: 20 ms');
    expect(root().title).toContain('App: 1 ms');
    expect(root().title).toContain('Bluetooth');
  });

  it('goes back to the placeholder on null', () => {
    chip.show({ moduleMs: 3, processingMs: 1, outputMs: 10, totalMs: 14 });
    chip.show(null);
    expect(root().querySelector('.latency-value')!.textContent).toBe('-- ms');
  });
});
