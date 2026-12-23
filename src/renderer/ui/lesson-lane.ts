import { t } from '../i18n/i18n';
import type { TryGrade } from '../lessons/grader';
import type { LessonView, LessonViewState } from '../lessons/lesson-session';
import { ON_TIME_PASS, GRACE_PASS, HANDS_PASS } from '../lessons/grader';
import { BEATS_PER_BAR, COUNT_IN_BEATS } from '../lessons/rudiments';
import { graceLetters } from '../lessons/sticking';
import type { Target } from '../lessons/targets';
import { button, el } from './dom';

export interface LessonLaneHandlers {
  toggle(): void;
  again(): void;
  next(): void;
  back(): void;
  close(): void;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;

function scoreLine(g: TryGrade, handCheck: boolean): string[] {
  const accents = { ok: t('Accents ✓'), weak: t('Make the accents louder'), 'n/a': t('Accents: —'), keyboard: t('Accents: not checked (keyboard)') };
  const line = [t('On time {n}', { n: pct(g.onTime) }), accents[g.accents]];
  if (g.grace !== null) line.push(t('Grace notes {n}', { n: pct(g.grace) }));
  line.push(t('Early {early} · Late {late} · Missed {missed}', { early: g.early, late: g.late, missed: g.missed }));
  if (g.tendency) line.push(g.tendency === 'rushing' ? t('You rush') : t('You drag'));
  line.push(handCheck && g.hands !== null ? t('Hands {n}', { n: pct(g.hands) }) : t('Hands: not checked'));
  return line;
}

function verdict(g: TryGrade): string {
  if (g.passed) return t('Passed!');
  if (g.onTime < ON_TIME_PASS) return t('Try again: you need 90% on time');
  if (g.accents === 'weak') return t('Try again: make the accents louder');
  if (g.grace !== null && g.grace < GRACE_PASS) return t('Try again: work on the grace notes');
  if (g.hands !== null && g.hands < HANDS_PASS) return t('Try again: watch your hands');
  return t('Try again: you need 90% on time');
}

// The note lane: the bar being played, a line sweeping through it, and the score. It takes the timeline's place during a lesson.
export class LessonLane implements Omit<LessonView, 'highlight'> {
  private readonly title = el('h2', 'lesson-title');
  private readonly toggleBtn: HTMLButtonElement;
  private readonly againBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly notes = el('div', 'lesson-notes');
  private readonly nowLine = el('i', 'lesson-now');
  private readonly score = el('div', 'lesson-score');
  private readonly result = el('p', 'lesson-result');

  constructor(private readonly host: HTMLElement, h: LessonLaneHandlers) {
    const action = (name: keyof LessonLaneHandlers, label: string): HTMLButtonElement => {
      const b = button(`lesson-btn lesson-${name}`, label, () => h[name]());
      b.dataset.action = name;
      return b;
    };
    this.toggleBtn = action('toggle', '');
    this.againBtn = action('again', t('Again'));
    this.nextBtn = action('next', t('Next step'));
    const buttons = el('div', 'lesson-buttons');
    buttons.append(this.toggleBtn, this.againBtn, this.nextBtn, action('back', t('Back to lessons')), action('close', t('Close')));
    const head = el('header', 'lesson-head');
    head.append(this.title, buttons);
    const bar = el('div', 'lesson-bar');
    bar.append(this.notes, this.nowLine);
    const track = el('div', 'lesson-track');
    track.append(bar);
    const foot = el('footer', 'lesson-foot');
    foot.append(this.score, this.result);
    host.classList.add('lesson-lane');
    host.append(head, track, foot);
  }

  show(s: LessonViewState): void {
    this.host.hidden = false;
    this.title.textContent = t('Lesson: {name} · step {n} of 6 · {bpm} BPM', { name: t(s.rudiment.name), n: s.step + 1, bpm: s.bpm });
    const trying = s.phase === 'count-in' || s.phase === 'playing';
    this.toggleBtn.textContent = `${trying ? t('Stop') : t('Start')} (M)`;
    this.againBtn.hidden = s.phase !== 'done';
    this.nextBtn.hidden = s.step >= 5;

    this.notes.replaceChildren(...this.barNotes(s).map((target) => this.cell(target, s)));
    const playing = s.phase === 'playing' && s.barStart !== null;
    this.nowLine.hidden = !playing;
    if (playing) this.nowLine.style.left = `${Math.min(100, Math.max(0, ((s.now - s.barStart!) / s.barMs) * 100))}%`;

    this.score.replaceChildren(...(s.grade ? scoreLine(s.grade, s.handCheck).map((text) => el('span', 'lesson-score-item', text)) : []));
    this.result.hidden = s.phase !== 'done' || !s.grade;
    this.result.textContent = s.phase === 'done' && s.grade ? verdict(s.grade) : '';
    this.result.dataset.passed = String(s.grade?.passed === true);
  }

  hide(): void {
    this.host.hidden = true;
  }

  // The bar holding `now`, or the first graded bar before the notes start.
  private barNotes(s: LessonViewState): Target[] {
    if (s.barStart !== null) {
      const inBar = s.targets.filter((x) => x.time >= s.barStart! && x.time < s.barStart! + s.barMs);
      if (inBar.length) return inBar;
      if (s.phase === 'done') return s.targets.filter((x) => x.beat >= s.targets[s.targets.length - 1].beat - (s.targets[s.targets.length - 1].beat % BEATS_PER_BAR));
    }
    return s.targets.filter((x) => x.beat < COUNT_IN_BEATS + BEATS_PER_BAR);
  }

  private cell(target: Target, s: LessonViewState): HTMLElement {
    const cell = el('span', 'lesson-note');
    cell.dataset.status = s.grade?.notes[target.index]?.status ?? 'pending';
    cell.dataset.accent = String(target.accent);
    cell.dataset.hand = target.hand;
    cell.style.left = `${((target.beat % BEATS_PER_BAR) / BEATS_PER_BAR) * 100}%`;
    if (target.grace) cell.append(el('small', 'lesson-grace', graceLetters(target.hand, target.grace)));
    cell.append(target.hand);
    return cell;
  }
}
