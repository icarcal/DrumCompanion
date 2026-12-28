import type { TryGrade } from '../../lessons/grader';
import type { LessonViewState } from '../../lessons/lesson-session';
import { rudimentById } from '../../lessons/rudiments';
import { buildTargets } from '../../lessons/targets';
import { LessonLane } from '../lesson-lane';

const r = rudimentById('single-paradiddle')!;
const beatTime = (b: number) => 1000 + b * 1000;
const targets = buildTargets(r, beatTime);

const grade = (over: Partial<TryGrade> = {}): TryGrade => ({
  notes: targets.map((_, i) => ({ status: i === 1 ? 'late' : i < 4 ? 'on-time' : 'pending', offsetMs: 0, handOk: null, graceOk: null })),
  onTime: 0.92,
  early: 1,
  late: 2,
  missed: 3,
  extras: 0,
  accents: 'ok',
  grace: null,
  hands: null,
  tendency: null,
  passed: false,
  ...over,
});

const state = (over: Partial<LessonViewState> = {}): LessonViewState => ({
  rudiment: r,
  step: 1,
  bpm: 75,
  phase: 'playing',
  targets,
  grade: grade(),
  now: beatTime(5),
  barStart: beatTime(4),
  barMs: 4000,
  handCheck: false,
  ...over,
});

function setup() {
  const host = document.createElement('section');
  host.hidden = true;
  document.body.appendChild(host);
  const h = { toggle: jest.fn(), again: jest.fn(), next: jest.fn(), back: jest.fn(), close: jest.fn() };
  const lane = new LessonLane(host, h);
  const q = <T extends Element>(sel: string) => host.querySelector(sel) as T;
  const text = () => host.textContent ?? '';
  return { host, lane, h, q, text };
}

describe('LessonLane', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows the step header and appears', () => {
    const { lane, host, q } = setup();
    lane.show(state());
    expect(host.hidden).toBe(false);
    expect(q('.lesson-title').textContent).toBe('Lesson: Single paradiddle · step 2 of 6 · 75 BPM');
    lane.hide();
    expect(host.hidden).toBe(true);
  });

  it('marks statuses and accents on the notes of the current bar', () => {
    const { lane, host } = setup();
    lane.show(state());
    const cells = [...host.querySelectorAll<HTMLElement>('.lesson-note')];
    expect(cells).toHaveLength(16);
    expect(cells.map((c) => c.dataset.status).slice(0, 5)).toEqual(['on-time', 'late', 'on-time', 'on-time', 'pending']);
    expect(cells.map((c) => c.dataset.accent === 'true').slice(0, 5)).toEqual([true, false, false, false, true]);
    expect(cells[0].textContent).toBe('R');
    expect(cells[2].style.left).toBe('12.5%');
  });

  it('shows grace notes before their note', () => {
    const { lane, host } = setup();
    const flam = rudimentById('flam')!;
    lane.show(state({ rudiment: flam, targets: buildTargets(flam, beatTime), grade: null, phase: 'ready', barStart: null }));
    const first = host.querySelector('.lesson-note')!;
    expect(first.querySelector('.lesson-grace')!.textContent).toBe('l');
    expect(first.textContent).toBe('lR');
  });

  it('puts the now line at the bar position while playing', () => {
    const { lane, q } = setup();
    lane.show(state({ now: beatTime(5) }));
    expect(q<HTMLElement>('.lesson-now').hidden).toBe(false);
    expect(q<HTMLElement>('.lesson-now').style.left).toBe('25%');
    lane.show(state({ phase: 'ready', grade: null, barStart: null }));
    expect(q<HTMLElement>('.lesson-now').hidden).toBe(true);
  });

  it('shows the score line in order', () => {
    const { lane, q } = setup();
    lane.show(state({ grade: grade({ tendency: 'rushing' }) }));
    expect([...q('.lesson-score').children].map((c) => c.textContent)).toEqual([
      'On time 92%',
      'Accents ✓',
      'Early 1 · Late 2 · Missed 3',
      'You rush',
      'Hands: not checked',
    ]);
  });

  it('shows each accent message, grace notes and hands', () => {
    const { lane, q, text } = setup();
    const line = () => [...q('.lesson-score').children].map((c) => c.textContent);
    lane.show(state({ grade: grade({ accents: 'weak' }) }));
    expect(line()).toContain('Make the accents louder');
    lane.show(state({ grade: grade({ accents: 'n/a' }) }));
    expect(line()).toContain('Accents: —');
    lane.show(state({ grade: grade({ accents: 'keyboard', grace: 0.75, hands: 0.5, tendency: 'dragging' }), handCheck: true }));
    expect(line()).toEqual(['On time 92%', 'Accents: not checked (keyboard)', 'Grace notes 75%', 'Early 1 · Late 2 · Missed 3', 'You drag', 'Hands 50%']);
    lane.show(state({ grade: null, phase: 'ready', barStart: null }));
    expect(text()).not.toContain('On time');
  });

  it('says passed or why not when done', () => {
    const { lane, q } = setup();
    lane.show(state({ phase: 'done', grade: grade({ passed: true, onTime: 0.95 }) }));
    expect(q('.lesson-result').textContent).toBe('Passed!');
    lane.show(state({ phase: 'done', grade: grade({ onTime: 0.5 }) }));
    expect(q('.lesson-result').textContent).toBe('Try again: you need 90% on time');
    lane.show(state({ phase: 'done', grade: grade({ accents: 'weak' }) }));
    expect(q('.lesson-result').textContent).toBe('Try again: make the accents louder');
    lane.show(state({ phase: 'done', grade: grade({ grace: 0.5 }) }));
    expect(q('.lesson-result').textContent).toBe('Try again: work on the grace notes');
    lane.show(state({ phase: 'done', grade: grade({ hands: 0.5 }), handCheck: true }));
    expect(q('.lesson-result').textContent).toBe('Try again: watch your hands');
    lane.show(state());
    expect(q<HTMLElement>('.lesson-result').hidden).toBe(true);
  });

  it('hides Next step on the last step and the buttons call their handlers', () => {
    const { lane, q, h } = setup();
    lane.show(state({ phase: 'done', step: 5 }));
    expect(q<HTMLElement>('[data-action="next"]').hidden).toBe(true);
    lane.show(state({ phase: 'done', step: 2 }));
    expect(q<HTMLElement>('[data-action="next"]').hidden).toBe(false);
    for (const a of ['toggle', 'again', 'next', 'back', 'close'] as const) {
      q<HTMLButtonElement>(`[data-action="${a}"]`).click();
      expect(h[a]).toHaveBeenCalledTimes(1);
    }
  });

  it('the start button says Stop during a try', () => {
    const { lane, q } = setup();
    lane.show(state({ phase: 'ready', grade: null, barStart: null }));
    expect(q('[data-action="toggle"]').textContent).toBe('Start (M)');
    lane.show(state({ phase: 'count-in' }));
    expect(q('[data-action="toggle"]').textContent).toBe('Stop (M)');
  });
});
