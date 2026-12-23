import type { DrumPieceId } from '../../drums/drum-types';
import { DEFAULT_PROGRESS, LessonProgress, stepsOf } from '../lesson-progress';
import { LessonMetronome, LessonSession, LessonView, LessonViewState } from '../lesson-session';
import { rudimentById } from '../rudiments';
import type { AudioEngine } from '../../audio/audio-engine';
import { MetronomeController } from '../../metronome/metronome-controller';
import { DEFAULT_METRONOME } from '../../metronome/metronome-settings';

const LEAD = 30;

function setup(progress: LessonProgress = DEFAULT_PROGRESS) {
  const starts: ((at: number) => void)[] = [];
  const halts: (() => void)[] = [];
  const metronome: jest.Mocked<LessonMetronome> = {
    lock: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(() => halts.forEach((h) => h())),
    onStart: jest.fn((cb) => {
      starts.push(cb);
      return () => {};
    }),
    onHalt: jest.fn((cb) => {
      halts.push(cb);
      return () => {};
    }),
  };
  const states: LessonViewState[] = [];
  const view: jest.Mocked<LessonView> = { show: jest.fn((s: LessonViewState) => {
      states.push(s);
    }), hide: jest.fn(), highlight: jest.fn() };
  let beat0: number | null = null;
  let beatMs = 1000;
  const position = jest.fn(async () => {
    if (beat0 === null) return null;
    const since = Date.now() - beat0;
    const k = Math.floor(since / beatMs);
    return { barBeat: ((k % 4) + 4) % 4, msSinceBeat: since - k * beatMs };
  });
  let saved: LessonProgress | null = null;
  const onOpen = jest.fn();
  const session = new LessonSession({
    metronome,
    view,
    position,
    progress: () => saved ?? progress,
    saveProgress: (p) => {
      saved = p;
    },
    now: () => Date.now(),
    onOpen,
  });
  // The metronome really starts now; its first beat is heard LEAD ms later.
  const fireStart = (bpm: number) => {
    beatMs = 60000 / bpm;
    beat0 = Date.now() + LEAD;
    starts.forEach((s) => s(Date.now()));
  };
  const beatTime = (b: number) => beat0! + b * beatMs;
  return { session, metronome, view, states, position, onOpen, fireStart, beatTime, saved: () => saved, halt: () => halts.forEach((h) => h()), last: () => states[states.length - 1] };
}

// Plays every note of the open lesson on time, on the snare (or the left pad for left-hand notes when asked).
function playAll(t: ReturnType<typeof setup>, id: string, o: { leftPad?: DrumPieceId } = {}) {
  const r = rudimentById(id)!;
  for (let k = 0; k < 32 / r.beats; k++) {
    for (const n of r.notes) {
      const time = t.beatTime(4 + k * r.beats + n.at);
      const piece = o.leftPad && n.hand === 'L' ? o.leftPad : 'snare';
      t.session.hit(piece, n.accent ? 100 : 70, time, false);
    }
  }
}

describe('LessonSession', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(100000);
  });
  afterEach(() => jest.useRealTimers());

  it('open locks the step tempo in 4/4 and shows the lesson ready', () => {
    const t = setup();
    t.session.open('single-paradiddle', 2);
    expect(t.metronome.lock).toHaveBeenLastCalledWith({ bpm: 90, meter: '4/4' });
    expect(t.onOpen).toHaveBeenLastCalledWith(true);
    expect(t.session.isOpen).toBe(true);
    expect(t.last()).toMatchObject({ phase: 'ready', step: 2, bpm: 90, grade: null, handCheck: false });
    expect(t.last().rudiment.id).toBe('single-paradiddle');
    expect(t.last().targets).toHaveLength(128);
  });

  it('a clean try passes and saves', async () => {
    const t = setup();
    t.session.open('single-paradiddle', 0);
    t.session.toggle();
    expect(t.metronome.start).toHaveBeenCalledTimes(1);
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    playAll(t, 'single-paradiddle');
    jest.advanceTimersByTime(40000);
    expect(t.last().phase).toBe('done');
    expect(t.last().grade).toMatchObject({ onTime: 1, accents: 'ok', passed: true });
    expect(t.metronome.stop).toHaveBeenCalled();
    expect(stepsOf(t.saved()!, 'single-paradiddle')[0]).toEqual({ passed: true, best: 1 });
  });

  it('a try starts only when the metronome really starts', async () => {
    const t = setup();
    t.session.open('single-stroke', 0);
    t.session.toggle();
    expect(t.last().phase).toBe('count-in');
    await jest.advanceTimersByTimeAsync(5000);
    expect(t.position).not.toHaveBeenCalled();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    expect(t.position).toHaveBeenCalled();
    expect(t.last().phase).toBe('count-in');
    expect(t.last().barStart).toBe(t.beatTime(0));
    jest.advanceTimersByTime(4000);
    expect(t.last().phase).toBe('playing');
    expect(t.last().barStart).toBe(t.beatTime(4));
  });

  it('kick and hi-hat hits are ignored in one-pad mode', async () => {
    const t = setup();
    t.session.open('single-stroke', 0);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    playAll(t, 'single-stroke');
    for (let b = 4; b < 36; b++) {
      t.session.hit('kick', 90, t.beatTime(b + 0.1), false);
      t.session.hit('hihat-closed', 90, t.beatTime(b + 0.6), false);
    }
    jest.advanceTimersByTime(40000);
    expect(t.last().grade).toMatchObject({ extras: 0, passed: true, hands: null });
  });

  it('with the hand check, the left pad is the left hand and other pads are ignored', async () => {
    const t = setup({ ...DEFAULT_PROGRESS, handCheck: true, leftPad: 'tom-low' });
    t.session.open('single-paradiddle', 0);
    expect(t.last().handCheck).toBe(true);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    playAll(t, 'single-paradiddle', { leftPad: 'tom-low' });
    for (let b = 4; b < 36; b++) t.session.hit('crash', 90, t.beatTime(b + 0.6), false);
    jest.advanceTimersByTime(40000);
    expect(t.last().grade).toMatchObject({ hands: 1, extras: 0, passed: true });
  });

  it('the audio restarting mid-try throws the try away and saves nothing', async () => {
    const t = setup();
    t.session.open('single-stroke', 0);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    jest.advanceTimersByTime(5800);
    t.halt();
    expect(t.last().phase).toBe('ready');
    jest.advanceTimersByTime(40000);
    expect(t.last().phase).toBe('ready');
    expect(t.saved()).toBeNull();

    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    jest.advanceTimersByTime(5800);
    t.session.audioBusy();
    expect(t.last().phase).toBe('ready');
    expect(t.saved()).toBeNull();
  });

  it('toggle mid-try stops without grading', async () => {
    const t = setup();
    t.session.open('single-stroke', 0);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    jest.advanceTimersByTime(5800);
    const stops = t.metronome.stop.mock.calls.length;
    t.session.toggle();
    expect(t.metronome.stop).toHaveBeenCalledTimes(stops + 1);
    expect(t.last()).toMatchObject({ phase: 'ready', grade: null });
    jest.advanceTimersByTime(40000);
    expect(t.states.some((s) => s.phase === 'done')).toBe(false);
    expect(t.saved()).toBeNull();
  });

  it('close mid-try stops, unlocks and hides', async () => {
    const t = setup();
    t.session.open('single-stroke', 0);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    jest.advanceTimersByTime(5800);
    t.session.close();
    expect(t.metronome.stop).toHaveBeenCalled();
    expect(t.metronome.lock).toHaveBeenLastCalledWith(null);
    expect(t.view.hide).toHaveBeenCalled();
    expect(t.view.highlight).toHaveBeenLastCalledWith(null);
    expect(t.onOpen).toHaveBeenLastCalledWith(false);
    expect(t.session.isOpen).toBe(false);
    const shown = t.states.length;
    jest.advanceTimersByTime(40000);
    expect(t.states.length).toBe(shown);
    expect(t.saved()).toBeNull();
  });

  it('open another lesson mid-try stops the first and locks the new tempo', async () => {
    const t = setup();
    t.session.open('single-stroke', 0);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    jest.advanceTimersByTime(5800);
    t.session.open('flam', 2);
    expect(t.metronome.stop).toHaveBeenCalled();
    expect(t.metronome.lock).toHaveBeenLastCalledWith({ bpm: 90, meter: '4/4' });
    expect(t.last()).toMatchObject({ phase: 'ready', step: 2 });
    expect(t.onOpen).toHaveBeenCalledTimes(1);
  });

  it('highlight follows the next note’s hand', async () => {
    const t = setup({ ...DEFAULT_PROGRESS, handCheck: true });
    t.session.open('single-paradiddle', 0);
    t.session.toggle();
    t.fireStart(60);
    await jest.advanceTimersByTimeAsync(200);
    jest.advanceTimersByTime(3300);
    expect(t.view.highlight).toHaveBeenLastCalledWith('R');
    t.session.hit('snare', 100, t.beatTime(4), false);
    jest.advanceTimersByTime(600);
    expect(t.view.highlight).toHaveBeenLastCalledWith('L');
  });

  it('ignores hits when no try is running, and an unknown rudiment does not open', () => {
    const t = setup();
    t.session.open('nope', 0);
    expect(t.session.isOpen).toBe(false);
    t.session.open('single-stroke', 0);
    t.session.hit('snare', 90, Date.now(), false);
    t.session.toggle();
    expect(t.metronome.start).toHaveBeenCalledTimes(1);
  });

  it('a try starts even when the metronome was already playing before the lesson opened', () => {
    const engine = { startMetronome: jest.fn(), stopMetronome: jest.fn(), metronomePosition: jest.fn(async () => null), hasKitHihat: () => true };
    const metronome = new MetronomeController({
      engine: () => engine as unknown as AudioEngine,
      view: { setRunning: jest.fn(), showBeat: jest.fn(), setSettings: jest.fn(), setKitHihatMissing: jest.fn(), setLocked: jest.fn() },
      save: () => {},
      initial: DEFAULT_METRONOME,
      now: () => Date.now(),
    });
    metronome.audioReady();
    metronome.start();
    const states: LessonViewState[] = [];
    const session = new LessonSession({
      metronome,
      view: { show: (s) => void states.push(s), hide: () => {}, highlight: () => {} },
      position: () => engine.metronomePosition(),
      progress: () => DEFAULT_PROGRESS,
      saveProgress: () => {},
      now: () => Date.now(),
    });
    session.open('single-stroke', 0);
    engine.metronomePosition.mockClear();
    session.toggle();
    expect(metronome.running).toBe(true);
    expect(engine.startMetronome).toHaveBeenLastCalledWith(expect.objectContaining({ bpm: 60, beatsPerBar: 4 }));
    expect(engine.metronomePosition).toHaveBeenCalled();
  });
});
