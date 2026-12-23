import type { Hand } from './rudiments';
import type { Target } from './targets';

// `hand` is null in one-pad mode, where the app can't tell the hands apart.
export interface LessonHit {
  time: number;
  velocity: number;
  hand: Hand | null;
  keyboard: boolean;
}

export interface GradeOptions {
  windowMs: number;
  checkHands: boolean;
  // While a try runs: notes whose time to be hit has not passed yet are pending.
  now?: number;
}

export type NoteStatus = 'pending' | 'on-time' | 'early' | 'late' | 'missed';

export interface NoteGrade {
  status: NoteStatus;
  offsetMs: number | null;
  handOk: boolean | null;
  graceOk: boolean | null;
}

export interface TryGrade {
  notes: NoteGrade[];
  onTime: number;
  early: number;
  late: number;
  missed: number;
  extras: number;
  accents: 'ok' | 'weak' | 'n/a' | 'keyboard';
  grace: number | null;
  hands: number | null;
  tendency: 'rushing' | 'dragging' | null;
  passed: boolean;
}

export const ON_TIME_PASS = 0.9;
export const ACCENT_RATIO = 1.25;
export const GRACE_PASS = 0.8;
export const HANDS_PASS = 0.9;

// Grace notes fall this many ms before their main note: a flam's one, a drag's two.
const GRACE_MAX = [0, 60, 80];
const GRACE_MIN = [0, 10, 0];

const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

// Each note claims a zone of time around it; zones never overlap, and a note with grace notes reaches further back.
function zones(targets: Target[], radius: number): [number, number][] {
  const boundary = (a: Target, b: Target): number => {
    const mid = (a.time + b.time) / 2;
    return b.grace ? Math.max(a.time, Math.min(mid, b.time - GRACE_MAX[b.grace])) : mid;
  };
  return targets.map((t, i) => {
    const before = radius + GRACE_MAX[t.grace];
    const start = i > 0 ? Math.max(t.time - before, boundary(targets[i - 1], t)) : t.time - before;
    const end = i < targets.length - 1 ? Math.min(t.time + radius, boundary(t, targets[i + 1])) : t.time + radius;
    return [start, end];
  });
}

export function gradeTry(targets: Target[], hits: LessonHit[], o: GradeOptions): TryGrade {
  const radius = 2 * o.windowMs;
  const claims = zones(targets, radius);
  const assigned: LessonHit[][] = targets.map(() => []);
  let extras = 0;
  const sorted = [...hits].sort((a, b) => a.time - b.time);
  let z = 0;
  for (const hit of sorted) {
    while (z < claims.length && claims[z][1] <= hit.time) z++;
    if (z < claims.length && hit.time >= claims[z][0]) assigned[z].push(hit);
    else extras++;
  }

  const mains: (LessonHit | null)[] = [];
  const graces: LessonHit[][] = [];
  targets.forEach((t, i) => {
    const mine = assigned[i];
    if (mine.length === 0) {
      mains.push(null);
      graces.push([]);
      return;
    }
    let main: LessonHit;
    let grace: LessonHit[] = [];
    if (t.grace) {
      main = mine[mine.length - 1];
      grace = mine
        .filter((h) => h !== main && h.time >= main.time - GRACE_MAX[t.grace] && h.time <= main.time - GRACE_MIN[t.grace])
        .slice(-t.grace);
    } else {
      main = mine.reduce((best, h) => (Math.abs(h.time - t.time) < Math.abs(best.time - t.time) ? h : best));
    }
    extras += mine.length - 1 - grace.length;
    mains.push(main);
    graces.push(grace);
  });

  const keyboard = mains.some((m) => m?.keyboard === true) || graces.some((g) => g.some((h) => h.keyboard));
  const notes: NoteGrade[] = targets.map((t, i) => {
    const main = mains[i];
    if (!main) {
      const pending = o.now !== undefined && claims[i][1] > o.now;
      return { status: pending ? 'pending' : 'missed', offsetMs: null, handOk: null, graceOk: null };
    }
    const offsetMs = main.time - t.time;
    const status: NoteStatus = Math.abs(offsetMs) <= o.windowMs ? 'on-time' : offsetMs < 0 ? 'early' : 'late';
    const handOk = o.checkHands ? main.hand === t.hand : null;
    const g = graces[i];
    const graceOk = t.grace
      ? g.length === t.grace &&
        g.every((h) => keyboard || h.velocity < main.velocity) &&
        (!o.checkHands || g.every((h) => h.hand !== t.hand))
      : null;
    return { status, offsetMs, handOk, graceOk };
  });

  const count = (s: NoteStatus): number => notes.filter((n) => n.status === s).length;
  const graded = notes.filter((n) => n.status !== 'pending').length;
  const onTimeCount = count('on-time');
  const onTime = graded + extras > 0 ? onTimeCount / (graded + extras) : 0;

  const matched = targets.map((t, i) => ({ t, n: notes[i], m: mains[i] })).filter((x) => x.m !== null);
  let accents: TryGrade['accents'];
  if (!targets.some((t) => t.accent) || !targets.some((t) => !t.accent)) accents = 'n/a';
  else if (keyboard) accents = 'keyboard';
  else {
    const loud = matched.filter((x) => x.t.accent).map((x) => x.m!.velocity);
    const soft = matched.filter((x) => !x.t.accent).map((x) => x.m!.velocity);
    accents = loud.length && soft.length && mean(loud) >= ACCENT_RATIO * mean(soft) ? 'ok' : 'weak';
  }

  const withGrace = matched.filter((x) => x.t.grace);
  const grace = targets.some((t) => t.grace) ? (withGrace.length ? withGrace.filter((x) => x.n.graceOk).length / withGrace.length : 0) : null;
  const hands = o.checkHands ? (matched.length ? matched.filter((x) => x.n.handOk).length / matched.length : 0) : null;

  const drift = matched.length ? mean(matched.map((x) => x.n.offsetMs!)) : 0;
  const tendency = drift < -o.windowMs / 3 ? 'rushing' : drift > o.windowMs / 3 ? 'dragging' : null;

  const passed =
    onTime >= ON_TIME_PASS && accents !== 'weak' && (grace === null || grace >= GRACE_PASS) && (hands === null || hands >= HANDS_PASS);

  return { notes, onTime, early: count('early'), late: count('late'), missed: count('missed'), extras, accents, grace, hands, tendency, passed };
}
