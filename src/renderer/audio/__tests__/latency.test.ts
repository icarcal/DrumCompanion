import { LatencyMeter, MODULE_ALLOWANCE_MS, latencyRating } from '../latency';

describe('LatencyMeter', () => {
  it('has no estimate before the first hit', () => {
    expect(new LatencyMeter().estimate()).toBeNull();
  });

  it('adds the module allowance, the app processing time and the audio output latency', () => {
    const meter = new LatencyMeter();
    meter.record(2, 20);
    expect(meter.estimate()).toEqual({
      moduleMs: MODULE_ALLOWANCE_MS,
      processingMs: 2,
      outputMs: 20,
      totalMs: MODULE_ALLOWANCE_MS + 22,
    });
  });

  it('uses the median of recent hits so one slow hit does not jump the readout', () => {
    const meter = new LatencyMeter();
    for (const p of [1, 1, 1, 1, 40]) meter.record(p, 20);
    expect(meter.estimate()!.processingMs).toBe(1);
  });

  it('only keeps the most recent 16 hits', () => {
    const meter = new LatencyMeter();
    for (let i = 0; i < 16; i++) meter.record(50, 20);
    for (let i = 0; i < 16; i++) meter.record(1, 20);
    expect(meter.estimate()!.processingMs).toBe(1);
  });

  it('ignores negative or non-finite processing times and treats unknown output latency as 0', () => {
    const meter = new LatencyMeter();
    meter.record(-5, null);
    meter.record(Number.NaN, 10);
    expect(meter.estimate()).toEqual({ moduleMs: MODULE_ALLOWANCE_MS, processingMs: 0, outputMs: 10, totalMs: MODULE_ALLOWANCE_MS + 10 });
  });

  it('reset clears the readings', () => {
    const meter = new LatencyMeter();
    meter.record(1, 20);
    meter.reset();
    expect(meter.estimate()).toBeNull();
  });
});

describe('latencyRating', () => {
  it('rates up to 20 ms good, up to 35 ms ok and above that slow', () => {
    expect(latencyRating(20)).toBe('good');
    expect(latencyRating(21)).toBe('ok');
    expect(latencyRating(35)).toBe('ok');
    expect(latencyRating(36)).toBe('slow');
  });
});
