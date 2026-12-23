import { LessonHit, gradeTry } from '../grader';
import { rudimentById } from '../rudiments';
import { Target, buildTargets } from '../targets';

const at60 = (b: number): number => 1000 + b * 1000;
const targetsOf = (id: string, beatTime = at60): Target[] => buildTargets(rudimentById(id)!, beatTime);
const other = (h: 'R' | 'L'): 'R' | 'L' => (h === 'R' ? 'L' : 'R');

// One hit per note, exactly on time; accents louder; flams and drags get their grace notes 30 ms before.
function perfect(targets: Target[], o: { shift?: number; hands?: boolean; keyboard?: boolean } = {}): LessonHit[] {
  const hits: LessonHit[] = [];
  for (const t of targets) {
    const time = t.time + (o.shift ?? 0);
    for (let g = t.grace; g > 0; g--) {
      hits.push({ time: time - 15 * g - 15, velocity: o.keyboard ? 96 : 30, hand: o.hands ? other(t.hand) : null, keyboard: o.keyboard === true });
    }
    hits.push({ time, velocity: o.keyboard ? 96 : t.accent ? 100 : 70, hand: o.hands ? t.hand : null, keyboard: o.keyboard === true });
  }
  return hits;
}

describe('gradeTry', () => {
  it('perfect playing passes', () => {
    const g = gradeTry(targetsOf('single-paradiddle'), perfect(targetsOf('single-paradiddle')), { windowMs: 50, checkHands: false });
    expect(g.onTime).toBe(1);
    expect(g.accents).toBe('ok');
    expect(g.extras).toBe(0);
    expect(g.hands).toBeNull();
    expect(g.grace).toBeNull();
    expect(g.passed).toBe(true);
  });

  it('hits 30 ms late are late at window 20 and on time at window 50', () => {
    const targets = targetsOf('single-stroke');
    const hits = perfect(targets, { shift: 30 });
    const strict = gradeTry(targets, hits, { windowMs: 20, checkHands: false });
    expect(strict.notes[0]).toMatchObject({ status: 'late', offsetMs: 30 });
    expect(strict.late).toBe(128);
    expect(strict.onTime).toBe(0);
    expect(strict.passed).toBe(false);
    expect(gradeTry(targets, hits, { windowMs: 50, checkHands: false }).notes[0].status).toBe('on-time');
  });

  it('a hit 2.5 windows off is an extra and the note is missed', () => {
    const targets = targetsOf('single-stroke');
    const hits = perfect(targets);
    hits[3] = { ...hits[3], time: hits[3].time - 50 };
    const g = gradeTry(targets, hits, { windowMs: 20, checkHands: false });
    expect(g.notes[3].status).toBe('missed');
    expect(g.missed).toBe(1);
    expect(g.extras).toBe(1);
    expect(g.early).toBe(0);
  });

  it('flat accents are weak and fail', () => {
    const targets = targetsOf('single-paradiddle');
    const hits = perfect(targets).map((h) => ({ ...h, velocity: 80 }));
    const g = gradeTry(targets, hits, { windowMs: 50, checkHands: false });
    expect(g.accents).toBe('weak');
    expect(g.onTime).toBe(1);
    expect(g.passed).toBe(false);
  });

  it('single stroke roll has no accents to check', () => {
    const targets = targetsOf('single-stroke');
    expect(gradeTry(targets, perfect(targets), { windowMs: 50, checkHands: false }).accents).toBe('n/a');
  });

  it('keyboard hits skip the accent check', () => {
    const targets = targetsOf('single-paradiddle');
    const g = gradeTry(targets, perfect(targets, { keyboard: true }), { windowMs: 50, checkHands: false });
    expect(g.accents).toBe('keyboard');
    expect(g.passed).toBe(true);
  });

  it('keyboard flams are judged by time only', () => {
    const targets = targetsOf('flam');
    const g = gradeTry(targets, perfect(targets, { keyboard: true }), { windowMs: 50, checkHands: false });
    expect(g.grace).toBe(1);
    expect(g.passed).toBe(true);
  });

  it('extra hits lower the score', () => {
    const targets = targetsOf('single-stroke');
    const hits = perfect(targets);
    for (let i = 0; i < 20; i++) hits.push({ time: targets[i].time + 125, velocity: 60, hand: null, keyboard: false });
    const g = gradeTry(targets, hits, { windowMs: 50, checkHands: false });
    expect(g.extras).toBe(20);
    expect(g.onTime).toBeCloseTo(128 / 148, 9);
  });

  it('rushing is reported', () => {
    const targets = targetsOf('single-stroke');
    const g = gradeTry(targets, perfect(targets, { shift: -12 }), { windowMs: 30, checkHands: false });
    expect(g.onTime).toBe(1);
    expect(g.tendency).toBe('rushing');
    expect(gradeTry(targets, perfect(targets, { shift: 12 }), { windowMs: 30, checkHands: false }).tendency).toBe('dragging');
    expect(gradeTry(targets, perfect(targets, { shift: 5 }), { windowMs: 30, checkHands: false }).tendency).toBeNull();
  });

  it('a flam grace note is not graded as an early main note', () => {
    const targets = targetsOf('flam');
    const g = gradeTry(targets, perfect(targets), { windowMs: 50, checkHands: false });
    expect(g.notes[0]).toEqual({ status: 'on-time', offsetMs: 0, handOk: null, graceOk: true });
    expect(g.extras).toBe(0);
    expect(g.grace).toBe(1);
  });

  it('a flam grace louder than its main note is wrong', () => {
    const targets = targetsOf('flam');
    const hits = perfect(targets).map((h, i) => (i === 0 ? { ...h, velocity: 120 } : h));
    expect(gradeTry(targets, hits, { windowMs: 50, checkHands: false }).notes[0].graceOk).toBe(false);
  });

  it('a flam tap grace at 130 BPM belongs to its own flam', () => {
    const targets = targetsOf('flam-tap', (b) => (b * 60000) / 130);
    const g = gradeTry(targets, perfect(targets), { windowMs: 25, checkHands: false });
    expect(g.extras).toBe(0);
    expect(g.onTime).toBe(1);
    expect(g.grace).toBe(1);
    expect(g.notes.every((n) => n.status === 'on-time' && n.offsetMs === 0)).toBe(true);
    expect(g.passed).toBe(true);
  });

  it('drags need both grace notes', () => {
    const targets = targetsOf('drag');
    const hits = perfect(targets);
    hits.splice(0, 1);
    const g = gradeTry(targets, hits, { windowMs: 50, checkHands: false });
    expect(g.notes[0].graceOk).toBe(false);
    expect(g.notes[1].graceOk).toBe(true);
  });

  it('an unwanted flam is an extra', () => {
    const targets = targetsOf('single-stroke');
    const hits = perfect(targets);
    hits.push({ time: targets[5].time - 20, velocity: 30, hand: null, keyboard: false });
    const g = gradeTry(targets, hits, { windowMs: 50, checkHands: false });
    expect(g.extras).toBe(1);
    expect(g.notes[5].status).toBe('on-time');
  });

  it('hands: a left note on the right pad is a hands error, still on time', () => {
    const targets = targetsOf('single-paradiddle');
    const hits = perfect(targets, { hands: true });
    hits[1] = { ...hits[1], hand: 'R' };
    const g = gradeTry(targets, hits, { windowMs: 50, checkHands: true });
    expect(g.notes[1]).toMatchObject({ status: 'on-time', handOk: false });
    expect(g.hands).toBeCloseTo(127 / 128, 9);
    expect(g.passed).toBe(true);
    const many = perfect(targets, { hands: true }).map((h, i) => (i < 20 ? { ...h, hand: other(h.hand!) } : h));
    expect(gradeTry(targets, many, { windowMs: 50, checkHands: true }).passed).toBe(false);
  });

  it('no hits at all', () => {
    for (const [id, accents] of [['single-paradiddle', 'weak'], ['single-stroke', 'n/a'], ['flam', 'n/a']] as const) {
      const g = gradeTry(targetsOf(id), [], { windowMs: 50, checkHands: true });
      expect(g.onTime).toBe(0);
      expect(g.missed).toBe(g.notes.length);
      expect(g.accents).toBe(accents);
      expect(g.passed).toBe(false);
      expect(g.tendency).toBeNull();
      for (const v of [g.onTime, g.grace ?? 0, g.hands ?? 0]) expect(Number.isNaN(v)).toBe(false);
    }
  });

  it('with now set, notes not yet due are pending and count in no total', () => {
    const targets = targetsOf('single-stroke');
    const g = gradeTry(targets, perfect(targets).slice(0, 10), { windowMs: 50, checkHands: false, now: targets[10].time });
    expect(g.notes.slice(0, 10).every((n) => n.status === 'on-time')).toBe(true);
    expect(g.notes.slice(10).every((n) => n.status === 'pending')).toBe(true);
    expect(g.missed).toBe(0);
    expect(g.onTime).toBe(1);
  });

  it('with nothing due yet the score is 0 and nothing is NaN', () => {
    const targets = targetsOf('single-stroke');
    const g = gradeTry(targets, [], { windowMs: 50, checkHands: false, now: 0 });
    expect(g.onTime).toBe(0);
    expect(g.notes.every((n) => n.status === 'pending')).toBe(true);
  });
});
