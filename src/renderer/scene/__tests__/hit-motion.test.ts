import { hitMotion, isResting, stepMotion, MotionState } from '../hit-motion';
import { visualFor } from '../visual-piece';

const rest = (): MotionState => ({ t: 99, v: 1, amp: 0 });

describe('visualFor', () => {
  it('maps hi-hat states to hihat', () => {
    expect(visualFor('hihat-closed')).toBe('hihat');
    expect(visualFor('hihat-open')).toBe('hihat');
    expect(visualFor('hihat-pedal')).toBe('hihat');
  });

  it('passes other pieces through unchanged', () => {
    expect(visualFor('kick')).toBe('kick');
    expect(visualFor('tom-low')).toBe('tom-low');
    expect(visualFor('ride')).toBe('ride');
  });
});

describe('hitMotion', () => {
  it('resets time and applies velocity', () => {
    const s = hitMotion('drum', rest(), 127);
    expect(s.t).toBe(0);
    expect(s.v).toBeCloseTo(1);
  });

  it('cymbal amp grows with velocity and is capped at 0.3', () => {
    const soft = hitMotion('cymbal', rest(), 40);
    const loud = hitMotion('cymbal', rest(), 127);
    expect(loud.amp).toBeGreaterThan(soft.amp);
    expect(loud.amp).toBeCloseTo(0.16);
    let s = rest();
    for (let i = 0; i < 10; i++) s = hitMotion('cymbal', s, 127);
    expect(s.amp).toBeCloseTo(0.3);
  });

  it('hihat amp grows by 0.03 per full hit and is capped at 0.05', () => {
    const one = hitMotion('hihat', rest(), 127);
    expect(one.amp).toBeCloseTo(0.03);
    const two = hitMotion('hihat', one, 127);
    expect(two.amp).toBeCloseTo(0.05);
  });

  it('drums do not gain amp', () => {
    expect(hitMotion('drum', rest(), 127).amp).toBe(0);
  });
});

describe('stepMotion', () => {
  it('cymbal amp decays toward 0', () => {
    let s = hitMotion('cymbal', rest(), 127);
    const start = s.amp;
    const once = stepMotion('cymbal', s, 0.1).state;
    expect(once.amp).toBeCloseTo(start * Math.exp(-1.3 * 0.1));
    for (let i = 0; i < 200; i++) s = stepMotion('cymbal', s, 0.05).state;
    expect(s.amp).toBeLessThan(0.001);
  });

  it('drum flash never exceeds 0.18', () => {
    let s = hitMotion('drum', rest(), 127);
    for (let i = 0; i < 30; i++) {
      const r = stepMotion('drum', s, 0.01);
      expect(r.flash).toBeLessThanOrEqual(0.18);
      s = r.state;
    }
    expect(stepMotion('drum', hitMotion('drum', rest(), 127), 0).flash).toBeCloseTo(0.18);
  });

  it('cymbal and hihat flash never exceed 0.15', () => {
    for (const kind of ['cymbal', 'hihat'] as const) {
      let s = hitMotion(kind, rest(), 127);
      for (let i = 0; i < 30; i++) {
        const r = stepMotion(kind, s, 0.01);
        expect(r.flash).toBeLessThanOrEqual(0.15);
        s = r.state;
      }
    }
  });

  it('flash is 0 after 0.2s', () => {
    for (const kind of ['drum', 'cymbal', 'hihat'] as const) {
      const s = hitMotion(kind, rest(), 127);
      expect(stepMotion(kind, s, 0.2).flash).toBe(0);
    }
  });

  it('hihat top cymbal lifts briefly after a hit', () => {
    const s = hitMotion('hihat', rest(), 127);
    expect(stepMotion('hihat', s, 0).lift).toBeCloseTo(0.012);
    expect(stepMotion('hihat', s, 0.2).lift).toBe(0);
  });

  it('drum shake settles to rest', () => {
    const s = hitMotion('drum', rest(), 127);
    expect(Math.abs(stepMotion('drum', s, 1).offsetY)).toBeLessThan(1e-6);
  });
});

describe('isResting', () => {
  it('is true before any hit, false right after one, and true again once it has died down', () => {
    for (const kind of ['drum', 'cymbal', 'hihat'] as const) {
      let s = rest();
      expect(isResting(s)).toBe(true);
      s = hitMotion(kind, s, 127);
      expect(isResting(s)).toBe(false);
      for (let i = 0; i < 60 * 10; i++) s = stepMotion(kind, s, 1 / 60).state;
      expect(isResting(s)).toBe(true);
    }
  });
});
