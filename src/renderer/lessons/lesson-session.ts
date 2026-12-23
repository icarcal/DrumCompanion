import type { DrumPieceId } from '../drums/drum-types';
import type { BeatPosition } from '../metronome/click-samples';
import type { MetronomeLock } from '../metronome/metronome-controller';
import { BeatAnchor } from './beat-anchor';
import { LessonHit, TryGrade, gradeTry } from './grader';
import { LessonProgress, LeftPad, recordTry } from './lesson-progress';
import { BEATS_PER_BAR, COUNT_IN_BEATS, Hand, Rudiment, STEP_WINDOWS_MS, rudimentById } from './rudiments';
import { Target, buildTargets } from './targets';

// The part of the metronome a lesson drives.
export interface LessonMetronome {
  lock(o: MetronomeLock | null): void;
  start(): void;
  stop(): void;
  onStart(cb: (at: number) => void): () => void;
  onHalt(cb: () => void): () => void;
}

export type LessonPhase = 'ready' | 'count-in' | 'playing' | 'done';

export interface LessonViewState {
  rudiment: Rudiment;
  step: number;
  bpm: number;
  phase: LessonPhase;
  targets: Target[];
  grade: TryGrade | null;
  now: number;
  barStart: number | null;
  barMs: number;
  handCheck: boolean;
}

export interface LessonView {
  show(state: LessonViewState): void;
  hide(): void;
  // The hand of the next note to play, or null when there is none.
  highlight(hand: Hand | null): void;
}

export interface SessionDeps {
  metronome: LessonMetronome;
  view: LessonView;
  position: () => Promise<BeatPosition | null>;
  progress: () => LessonProgress;
  saveProgress: (p: LessonProgress) => void;
  now?: () => number;
  onOpen?: (open: boolean) => void;
}

const POLL_MS = 100;
const RENDER_MS = 30;

interface Try {
  handCheck: boolean;
  leftPad: LeftPad;
  anchor: BeatAnchor | null;
  hits: LessonHit[];
  timers: ReturnType<typeof setInterval>[];
}

// Runs one lesson at a time: locks the metronome to the step's tempo, collects hits during a try, grades and saves it.
export class LessonSession {
  private cur: { rudiment: Rudiment; step: number } | null = null;
  private trying: Try | null = null;
  private phase: LessonPhase = 'ready';
  private grade: TryGrade | null = null;
  private stopping = false;
  private lit: Hand | null | undefined = undefined;
  private readonly now: () => number;

  constructor(private readonly deps: SessionDeps) {
    this.now = deps.now ?? (() => performance.now());
    deps.metronome.onStart((at) => this.started(at));
    deps.metronome.onHalt(() => {
      if (!this.stopping && this.trying) this.abort();
    });
  }

  get isOpen(): boolean {
    return this.cur !== null;
  }

  open(rudimentId: string, step: number): void {
    const rudiment = rudimentById(rudimentId);
    if (!rudiment) return;
    const wasOpen = this.isOpen;
    this.endTry();
    // A lesson always starts from a stopped metronome, so a try's start is the metronome's real start.
    this.deps.metronome.stop();
    this.cur = { rudiment, step: Math.max(0, Math.min(5, step)) };
    this.phase = 'ready';
    this.grade = null;
    this.deps.metronome.lock({ bpm: this.bpm(), meter: '4/4' });
    if (!wasOpen) this.deps.onOpen?.(true);
    this.render();
  }

  toggle(): void {
    if (!this.cur) return;
    if (this.trying) {
      this.abort();
      return;
    }
    const p = this.deps.progress();
    this.trying = { handCheck: p.handCheck, leftPad: p.leftPad, anchor: null, hits: [], timers: [] };
    this.phase = 'count-in';
    this.grade = null;
    this.render();
    this.deps.metronome.start();
  }

  hit(piece: DrumPieceId, velocity: number, time: number, keyboard: boolean): void {
    const tr = this.trying;
    if (!tr) return;
    let hand: Hand | null;
    if (tr.handCheck) {
      if (piece === 'snare') hand = 'R';
      else if (piece === tr.leftPad) hand = 'L';
      else return;
    } else {
      if (piece !== 'snare') return;
      hand = null;
    }
    tr.hits.push({ time, velocity, hand, keyboard });
  }

  audioBusy(): void {
    if (this.trying) this.abort();
  }

  close(): void {
    if (!this.cur) return;
    this.endTry();
    this.cur = null;
    this.deps.metronome.lock(null);
    this.light(null);
    this.lit = undefined;
    this.deps.view.hide();
    this.deps.onOpen?.(false);
  }

  private bpm(): number {
    return this.cur!.rudiment.tempos[this.cur!.step];
  }

  private beatMs(): number {
    return 60000 / this.bpm();
  }

  private windowMs(): number {
    return STEP_WINDOWS_MS[this.cur!.step];
  }

  private started(at: number): void {
    const tr = this.trying;
    if (!tr || tr.anchor) return;
    const anchor = new BeatAnchor(at, this.beatMs());
    tr.anchor = anchor;
    const poll = (): void => {
      const sent = this.now();
      void this.deps
        .position()
        .then((p) => {
          if (p && this.trying === tr) anchor.add(sent, this.now(), p);
        })
        .catch(() => {});
    };
    poll();
    tr.timers.push(setInterval(poll, POLL_MS), setInterval(() => this.tick(), RENDER_MS));
  }

  private targets(): Target[] {
    const anchor = this.trying?.anchor;
    const zero = anchor?.beatTime(0) ?? null;
    if (anchor && zero !== null) return buildTargets(this.cur!.rudiment, (b) => anchor.beatTime(b)!);
    return buildTargets(this.cur!.rudiment, (b) => b * this.beatMs());
  }

  private tick(): void {
    const tr = this.trying;
    if (!tr || !this.cur) return;
    const zero = tr.anchor?.beatTime(0) ?? null;
    if (zero === null) return;
    const now = this.now();
    const targets = this.targets();
    const last = targets[targets.length - 1];
    if (now > last.time + 2 * this.windowMs()) {
      this.finish(targets);
      return;
    }
    this.phase = now < zero + COUNT_IN_BEATS * this.beatMs() ? 'count-in' : 'playing';
    this.grade = gradeTry(targets, tr.hits, { windowMs: this.windowMs(), checkHands: tr.handCheck, now });
    this.render(targets, now);
  }

  private finish(targets: Target[]): void {
    const tr = this.trying!;
    const grade = gradeTry(targets, tr.hits, { windowMs: this.windowMs(), checkHands: tr.handCheck });
    const { rudiment, step } = this.cur!;
    this.endTry();
    this.deps.saveProgress(recordTry(this.deps.progress(), rudiment.id, step, grade));
    this.phase = 'done';
    this.grade = grade;
    this.render(targets);
  }

  private abort(): void {
    this.endTry();
    this.phase = 'ready';
    this.grade = null;
    this.render();
  }

  // Stops the try's timers and the metronome, without grading.
  private endTry(): void {
    const tr = this.trying;
    if (!tr) return;
    for (const timer of tr.timers) clearInterval(timer);
    this.trying = null;
    this.stopping = true;
    try {
      this.deps.metronome.stop();
    } finally {
      this.stopping = false;
    }
    this.light(null);
  }

  private render(targets = this.targets(), now = this.now()): void {
    const { rudiment, step } = this.cur!;
    const zero = this.trying?.anchor?.beatTime(0) ?? null;
    const barMs = BEATS_PER_BAR * this.beatMs();
    const barStart = zero === null ? null : zero + Math.max(0, Math.floor((now - zero) / barMs)) * barMs;
    const handCheck = this.trying?.handCheck ?? this.deps.progress().handCheck;
    if (this.trying && zero !== null && this.grade) {
      const next = this.grade.notes.findIndex((n) => n.status === 'pending');
      this.light(next === -1 ? null : targets[next].hand);
    }
    this.deps.view.show({ rudiment, step, bpm: this.bpm(), phase: this.phase, targets, grade: this.grade, now, barStart, barMs, handCheck });
  }

  private light(hand: Hand | null): void {
    if (hand === this.lit) return;
    this.lit = hand;
    this.deps.view.highlight(hand);
  }
}
