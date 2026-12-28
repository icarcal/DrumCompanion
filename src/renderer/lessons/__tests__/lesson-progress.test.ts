import type { TryGrade } from '../grader';
import { DEFAULT_PROGRESS, parseLessonProgress, recordTry, stepsOf, suggestedStep } from '../lesson-progress';

const grade = (onTime: number, passed: boolean): TryGrade => ({
  notes: [],
  onTime,
  early: 0,
  late: 0,
  missed: 0,
  extras: 0,
  accents: 'ok',
  grace: null,
  hands: null,
  tendency: null,
  passed,
});

describe('lesson progress', () => {
  it('parses garbage to the default', () => {
    expect(parseLessonProgress(undefined)).toEqual(DEFAULT_PROGRESS);
    expect(parseLessonProgress('junk')).toEqual(DEFAULT_PROGRESS);
    expect(DEFAULT_PROGRESS).toEqual({ steps: {}, handCheck: false, leftPad: 'tom-mid' });
  });

  it('keeps passed steps and best scores, padded to six', () => {
    const p = parseLessonProgress({ steps: { flam: [{ passed: true, best: 0.95 }, { passed: false, best: 0.5 }] }, handCheck: true, leftPad: 'ride' });
    expect(p.handCheck).toBe(true);
    expect(p.leftPad).toBe('ride');
    expect(stepsOf(p, 'flam')).toHaveLength(6);
    expect(stepsOf(p, 'flam')[0]).toEqual({ passed: true, best: 0.95 });
    expect(stepsOf(p, 'flam')[1]).toEqual({ passed: false, best: 0.5 });
    expect(stepsOf(p, 'flam')[5]).toEqual({ passed: false, best: null });
  });

  it('drops unknown rudiments and bad entries', () => {
    const p = parseLessonProgress({ steps: { nope: [{ passed: true, best: 1 }], drag: [{ passed: 'yes', best: 7 }, 3] } });
    expect(p.steps.nope).toBeUndefined();
    expect(stepsOf(p, 'drag')[0]).toEqual({ passed: false, best: null });
    expect(stepsOf(p, 'drag')[1]).toEqual({ passed: false, best: null });
  });

  it('a failed try never unpasses a step, and best keeps the max', () => {
    let p = recordTry(DEFAULT_PROGRESS, 'flam', 2, grade(0.92, true));
    p = recordTry(p, 'flam', 2, grade(0.4, false));
    expect(stepsOf(p, 'flam')[2]).toEqual({ passed: true, best: 0.92 });
    expect(stepsOf(DEFAULT_PROGRESS, 'flam')[2]).toEqual({ passed: false, best: null });
  });

  it('suggests the first unpassed step, or the last when all are passed', () => {
    let p = recordTry(DEFAULT_PROGRESS, 'drag', 0, grade(1, true));
    expect(suggestedStep(p, 'drag')).toBe(1);
    expect(suggestedStep(p, 'flam')).toBe(0);
    for (let s = 0; s < 6; s++) p = recordTry(p, 'drag', s, grade(1, true));
    expect(suggestedStep(p, 'drag')).toBe(5);
  });

  it('rejects a left pad not in LEFT_PADS', () => {
    expect(parseLessonProgress({ leftPad: 'snare' }).leftPad).toBe('tom-mid');
    expect(parseLessonProgress({ leftPad: 'tom-low' }).leftPad).toBe('tom-low');
  });
});
