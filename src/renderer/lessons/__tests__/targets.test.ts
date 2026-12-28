import { rudimentById } from '../rudiments';
import { buildTargets } from '../targets';

const beatTime = (b: number): number => 1000 + b * 500;

describe('buildTargets', () => {
  it('single stroke fills 8 bars with 128 notes, the first at beat 4', () => {
    const targets = buildTargets(rudimentById('single-stroke')!, beatTime);
    expect(targets).toHaveLength(128);
    expect(targets[0].beat).toBe(4);
    expect(targets[0].time).toBe(3000);
    expect(targets[127].beat).toBe(35.75);
  });

  it('the five stroke roll repeats every 4 beats', () => {
    const targets = buildTargets(rudimentById('five-stroke')!, beatTime);
    expect(targets).toHaveLength(80);
    expect(targets[10].beat).toBe(8);
  });

  it('triplet notes get fractional times', () => {
    const targets = buildTargets(rudimentById('double-paradiddle')!, beatTime);
    expect(targets[1].time).toBeCloseTo(1000 + (4 + 1 / 3) * 500, 6);
  });

  it('indexes run 0..n-1 and grace and accent carry over', () => {
    const targets = buildTargets(rudimentById('flam-accent')!, beatTime);
    targets.forEach((t, i) => expect(t.index).toBe(i));
    expect(targets.slice(0, 6).map((t) => [t.hand, t.accent, t.grace])).toEqual([
      ['R', true, 1],
      ['L', false, 0],
      ['R', false, 0],
      ['L', true, 1],
      ['R', false, 0],
      ['L', false, 0],
    ]);
  });
});
