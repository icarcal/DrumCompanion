import { isObj } from '../../shared/parse';
import type { TryGrade } from './grader';
import { rudimentById } from './rudiments';

export const LEFT_PADS = ['tom-high', 'tom-mid', 'tom-low', 'ride', 'crash'] as const;
export type LeftPad = (typeof LEFT_PADS)[number];

export interface StepProgress {
  passed: boolean;
  // The best share of notes on time, 0 to 1.
  best: number | null;
}

export interface LessonProgress {
  steps: Record<string, StepProgress[]>;
  handCheck: boolean;
  leftPad: LeftPad;
}

export const STEPS = 6;
export const DEFAULT_PROGRESS: LessonProgress = { steps: {}, handCheck: false, leftPad: 'tom-mid' };

const empty = (): StepProgress => ({ passed: false, best: null });

function parseStep(v: unknown): StepProgress {
  if (!isObj(v) || typeof v.passed !== 'boolean') return empty();
  const best = typeof v.best === 'number' && v.best >= 0 && v.best <= 1 ? v.best : null;
  return { passed: v.passed, best };
}

export function stepsOf(p: LessonProgress, id: string): StepProgress[] {
  const list = p.steps[id] ?? [];
  return Array.from({ length: STEPS }, (_, i) => list[i] ?? empty());
}

export function parseLessonProgress(v: unknown): LessonProgress {
  if (!isObj(v)) return DEFAULT_PROGRESS;
  const steps: Record<string, StepProgress[]> = {};
  if (isObj(v.steps)) {
    for (const [id, list] of Object.entries(v.steps)) {
      if (!rudimentById(id) || !Array.isArray(list)) continue;
      steps[id] = Array.from({ length: STEPS }, (_, i) => parseStep(list[i]));
    }
  }
  const leftPad = (LEFT_PADS as readonly unknown[]).includes(v.leftPad) ? (v.leftPad as LeftPad) : DEFAULT_PROGRESS.leftPad;
  return { steps, handCheck: v.handCheck === true, leftPad };
}

// A passed step stays passed; the best score only goes up.
export function recordTry(p: LessonProgress, id: string, step: number, g: TryGrade): LessonProgress {
  const list = stepsOf(p, id).map((s) => ({ ...s }));
  const s = list[step];
  s.passed = s.passed || g.passed;
  s.best = s.best === null ? g.onTime : Math.max(s.best, g.onTime);
  return { ...p, steps: { ...p.steps, [id]: list } };
}

export function suggestedStep(p: LessonProgress, id: string): number {
  const i = stepsOf(p, id).findIndex((s) => !s.passed);
  return i === -1 ? STEPS - 1 : i;
}
