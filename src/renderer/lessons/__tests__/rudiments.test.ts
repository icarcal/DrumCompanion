import { RUDIMENTS, rudimentById } from '../rudiments';

describe('rudiments', () => {
  it('has the 12 rudiments in order', () => {
    expect(RUDIMENTS.map((r) => r.id)).toEqual([
      'single-stroke',
      'double-stroke',
      'five-stroke',
      'single-paradiddle',
      'double-paradiddle',
      'triple-paradiddle',
      'flam',
      'flam-tap',
      'flam-accent',
      'flamadiddle',
      'drag',
      'single-ratamacue',
    ]);
  });

  it('every rudiment has six rising tempos within 30–300', () => {
    for (const r of RUDIMENTS) {
      expect(r.tempos).toHaveLength(6);
      for (let i = 0; i < 6; i++) {
        expect(r.tempos[i]).toBeGreaterThanOrEqual(30);
        expect(r.tempos[i]).toBeLessThanOrEqual(300);
        if (i > 0) expect(r.tempos[i]).toBeGreaterThan(r.tempos[i - 1]);
      }
    }
  });

  it('every note sits inside its pattern', () => {
    for (const r of RUDIMENTS) {
      expect(4 % r.beats).toBe(0);
      r.notes.forEach((n, i) => {
        expect(n.at).toBeGreaterThanOrEqual(0);
        expect(n.at).toBeLessThan(r.beats);
        if (i > 0) expect(n.at).toBeGreaterThan(r.notes[i - 1].at);
      });
    }
  });

  it('the single paradiddle sticks R L R R L R L L with accents on 1 and 5', () => {
    const r = rudimentById('single-paradiddle')!;
    expect(r.notes.map((n) => n.hand).join('')).toBe('RLRRLRLL');
    expect(r.notes.map((n, i) => (n.accent ? i : -1)).filter((i) => i >= 0)).toEqual([0, 4]);
    expect(r.notes.map((n) => n.at)).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75]);
  });

  it('flam notes have one grace note, drag notes two', () => {
    expect(rudimentById('flam')!.notes.map((n) => n.grace)).toEqual([1, 1]);
    expect(rudimentById('drag')!.notes.map((n) => n.grace)).toEqual([2, 2]);
    expect(rudimentById('flam-tap')!.notes.map((n) => n.grace ?? 0)).toEqual([1, 0, 1, 0]);
  });

  it('finds a rudiment by id', () => {
    expect(rudimentById('flam-tap')?.family).toBe('flams');
    expect(rudimentById('nope')).toBeUndefined();
  });
});
