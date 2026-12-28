import type { Message } from '../i18n/i18n';

export type Hand = 'R' | 'L';
export type Family = 'rolls' | 'diddles' | 'flams' | 'drags';

// `at` is in beats from the start of the pattern; `grace` is 1 for a flam, 2 for a drag.
export interface LessonNote {
  at: number;
  hand: Hand;
  accent?: true;
  grace?: 1 | 2;
}

export interface Rudiment {
  id: string;
  family: Family;
  name: Message;
  beats: 1 | 2 | 4;
  notes: LessonNote[];
  tempos: number[];
}

// "On time" by step: stricter as the tempo goes up.
export const STEP_WINDOWS_MS = [50, 45, 40, 30, 25, 20];
export const COUNT_IN_BEATS = 4;
export const TRY_BARS = 8;
export const BEATS_PER_BAR = 4;

export const FAMILIES: readonly { id: Family; name: Message }[] = [
  { id: 'rolls', name: 'Rolls' },
  { id: 'diddles', name: 'Diddles' },
  { id: 'flams', name: 'Flams' },
  { id: 'drags', name: 'Drags' },
];

// Sticking written as letters, one per note: R or L; '>' after a letter accents it; 'f' or 'd' before it adds a flam or drag.
function notes(sticking: string, step: number): LessonNote[] {
  const out: LessonNote[] = [];
  const tokens = sticking.split(' ');
  tokens.forEach((token, i) => {
    const grace = token.startsWith('f') ? 1 : token.startsWith('d') ? 2 : undefined;
    const hand = token.replace(/^[fd]/, '')[0] as Hand;
    const note: LessonNote = { at: i * step, hand };
    if (token.endsWith('>')) note.accent = true;
    if (grace) note.grace = grace;
    out.push(note);
  });
  return out;
}

const at = (list: LessonNote[], times: number[]): LessonNote[] => list.map((n, i) => ({ ...n, at: times[i] }));

export const RUDIMENTS: readonly Rudiment[] = [
  { id: 'single-stroke', family: 'rolls', name: 'Single stroke roll', beats: 1, notes: notes('R L R L', 0.25), tempos: [60, 80, 100, 120, 140, 160] },
  { id: 'double-stroke', family: 'rolls', name: 'Double stroke roll', beats: 1, notes: notes('R R L L', 0.25), tempos: [60, 75, 90, 105, 120, 140] },
  {
    id: 'five-stroke',
    family: 'rolls',
    name: 'Five stroke roll',
    beats: 4,
    notes: at(notes('R R L L R> L L R R L>', 1), [0, 0.25, 0.5, 0.75, 1, 2, 2.25, 2.5, 2.75, 3]),
    tempos: [60, 70, 85, 100, 115, 130],
  },
  { id: 'single-paradiddle', family: 'diddles', name: 'Single paradiddle', beats: 2, notes: notes('R> L R R L> R L L', 0.25), tempos: [60, 75, 90, 105, 120, 140] },
  { id: 'double-paradiddle', family: 'diddles', name: 'Double paradiddle', beats: 4, notes: notes('R> L R L R R L> R L R L L', 1 / 3), tempos: [60, 80, 100, 120, 140, 160] },
  {
    id: 'triple-paradiddle',
    family: 'diddles',
    name: 'Triple paradiddle',
    beats: 4,
    notes: notes('R> L R L R L R R L> R L R L R L L', 0.25),
    tempos: [60, 75, 90, 105, 120, 135],
  },
  { id: 'flam', family: 'flams', name: 'Flam', beats: 1, notes: notes('fR fL', 0.5), tempos: [60, 75, 90, 110, 130, 150] },
  { id: 'flam-tap', family: 'flams', name: 'Flam tap', beats: 1, notes: notes('fR R fL L', 0.25), tempos: [60, 70, 85, 100, 115, 130] },
  { id: 'flam-accent', family: 'flams', name: 'Flam accent', beats: 2, notes: notes('fR> L R fL> R L', 1 / 3), tempos: [60, 75, 90, 105, 120, 140] },
  { id: 'flamadiddle', family: 'flams', name: 'Flamadiddle', beats: 2, notes: notes('fR L R R fL R L L', 0.25), tempos: [60, 70, 80, 95, 110, 125] },
  { id: 'drag', family: 'drags', name: 'Drag', beats: 1, notes: notes('dR dL', 0.5), tempos: [60, 75, 90, 105, 120, 135] },
  {
    id: 'single-ratamacue',
    family: 'drags',
    name: 'Single ratamacue',
    beats: 4,
    notes: at(notes('dR L R L> dL R L R>', 1), [0, 1 / 3, 2 / 3, 1, 2, 7 / 3, 8 / 3, 3]),
    tempos: [60, 70, 85, 100, 115, 130],
  },
];

export const rudimentById = (id: string): Rudiment | undefined => RUDIMENTS.find((r) => r.id === id);
