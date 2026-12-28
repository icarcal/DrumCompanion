import type { AudioEngine } from '../../audio/audio-engine';
import type { BeatPosition, ClickPlan } from '../click-samples';
import { MetronomeController, MetronomeView, keepingTime } from '../metronome-controller';
import { DEFAULT_METRONOME, MetronomeSettings } from '../metronome-settings';

function setup(initial: MetronomeSettings = DEFAULT_METRONOME) {
  let position: BeatPosition | null = null;
  let hasHat = true;
  const engine = {
    startMetronome: jest.fn((_plan: ClickPlan) => {}),
    stopMetronome: jest.fn(),
    metronomePosition: jest.fn(async () => position),
    hasKitHihat: jest.fn(() => hasHat),
  };
  const view: jest.Mocked<MetronomeView> = {
    setRunning: jest.fn(),
    showBeat: jest.fn(),
    setSettings: jest.fn(),
    setKitHihatMissing: jest.fn(),
    setLocked: jest.fn(),
  };
  const saved: MetronomeSettings[] = [];
  const metronome = new MetronomeController({
    engine: () => engine as unknown as AudioEngine,
    view,
    save: (s) => saved.push(s),
    initial,
    now: () => Date.now(),
  });
  return {
    metronome,
    engine,
    view,
    saved,
    setPosition: (p: BeatPosition | null) => {
      position = p;
    },
    setHasHat: (v: boolean) => {
      hasHat = v;
    },
  };
}

const flush = () => Promise.resolve().then(() => Promise.resolve());

describe('MetronomeController', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('starts stopped and shows the saved settings', () => {
    const t = setup({ ...DEFAULT_METRONOME, bpm: 132 });
    expect(t.metronome.running).toBe(false);
    expect(t.view.setSettings).toHaveBeenCalledWith({ ...DEFAULT_METRONOME, bpm: 132 });
    expect(t.view.setRunning).toHaveBeenCalledWith(false);
  });

  it('toggle starts the click with a plan from the settings, and toggle again stops it', () => {
    const t = setup({ bpm: 90, meter: '6/8', sound: 'cowbell', volume: 0.5 });
    t.metronome.audioReady();
    t.metronome.toggle();
    expect(t.engine.startMetronome).toHaveBeenCalledWith({ bpm: 90, beatsPerBar: 6, sound: 'cowbell', volume: 0.5 });
    expect(t.view.setRunning).toHaveBeenLastCalledWith(true);
    t.metronome.toggle();
    expect(t.engine.stopMetronome).toHaveBeenCalledTimes(1);
    expect(t.view.setRunning).toHaveBeenLastCalledWith(false);
    expect(t.view.showBeat).toHaveBeenLastCalledWith(null);
  });

  it('update clamps, saves, and re-sends while running', () => {
    const t = setup();
    t.metronome.audioReady();
    t.metronome.update({ bpm: 400 });
    expect(t.saved[t.saved.length - 1].bpm).toBe(300);
    expect(t.view.setSettings).toHaveBeenLastCalledWith({ ...DEFAULT_METRONOME, bpm: 300 });
    expect(t.engine.startMetronome).not.toHaveBeenCalled();
    t.metronome.toggle();
    t.metronome.update({ meter: '3/4' });
    expect(t.engine.startMetronome).toHaveBeenLastCalledWith({ bpm: 300, beatsPerBar: 3, sound: 'woodblock', volume: 0.8 });
  });

  it('pauses while the audio is busy and starts again from beat 1 when ready', () => {
    const t = setup();
    t.metronome.audioReady();
    t.metronome.toggle();
    t.metronome.audioBusy();
    expect(t.engine.stopMetronome).toHaveBeenCalledTimes(1);
    expect(t.metronome.running).toBe(true);
    t.metronome.audioReady();
    expect(t.engine.startMetronome).toHaveBeenCalledTimes(2);
    expect(t.engine.stopMetronome).toHaveBeenCalledTimes(1);
  });

  it('turned on while the audio is busy, it waits for ready', () => {
    const t = setup();
    t.metronome.audioBusy();
    t.metronome.toggle();
    expect(t.metronome.running).toBe(true);
    expect(t.engine.startMetronome).not.toHaveBeenCalled();
    t.metronome.audioReady();
    expect(t.engine.startMetronome).toHaveBeenCalledTimes(1);
  });

  it('a failure stops it, and the next ready does not start it again', () => {
    const t = setup();
    t.metronome.audioReady();
    t.metronome.toggle();
    t.metronome.audioFailed();
    expect(t.metronome.running).toBe(false);
    expect(t.view.setRunning).toHaveBeenLastCalledWith(false);
    t.metronome.audioReady();
    expect(t.engine.startMetronome).toHaveBeenCalledTimes(1);
  });

  it('tells the view whether the kit has a closed hi-hat on every ready', () => {
    const t = setup();
    t.setHasHat(false);
    t.metronome.audioReady();
    expect(t.view.setKitHihatMissing).toHaveBeenLastCalledWith(true);
    t.setHasHat(true);
    t.metronome.audioReady();
    expect(t.view.setKitHihatMissing).toHaveBeenLastCalledWith(false);
  });

  it('lights the beat from the engine position, and moves it on between polls', async () => {
    const t = setup({ ...DEFAULT_METRONOME, bpm: 120 });
    t.metronome.audioReady();
    t.metronome.toggle();
    t.setPosition({ barBeat: 2, msSinceBeat: 100 });
    jest.advanceTimersByTime(250);
    await flush();
    expect(t.engine.metronomePosition).toHaveBeenCalled();
    expect(t.view.showBeat).toHaveBeenLastCalledWith(2);
    t.setPosition(null);
    jest.advanceTimersByTime(420);
    expect(t.view.showBeat).toHaveBeenLastCalledWith(3);
    jest.advanceTimersByTime(500);
    await flush();
    expect(t.view.showBeat).toHaveBeenLastCalledWith(0);
  });

  it('polls only while running', async () => {
    const t = setup();
    t.metronome.audioReady();
    jest.advanceTimersByTime(1000);
    expect(t.engine.metronomePosition).not.toHaveBeenCalled();
    t.metronome.toggle();
    t.metronome.toggle();
    t.engine.metronomePosition.mockClear();
    jest.advanceTimersByTime(1000);
    expect(t.engine.metronomePosition).not.toHaveBeenCalled();
  });
});

describe('keepingTime', () => {
  it('asks to keep time while the metronome runs, and passes everything on to the view', () => {
    const view = { setRunning: jest.fn(), showBeat: jest.fn(), setSettings: jest.fn(), setKitHihatMissing: jest.fn(), setLocked: jest.fn() };
    const keepTime = jest.fn();
    const wrapped = keepingTime(view, keepTime);
    wrapped.setRunning(true);
    expect(keepTime).toHaveBeenLastCalledWith(true);
    expect(view.setRunning).toHaveBeenLastCalledWith(true);
    wrapped.setRunning(false);
    expect(keepTime).toHaveBeenLastCalledWith(false);
    wrapped.showBeat(2);
    expect(view.showBeat).toHaveBeenCalledWith(2);
    wrapped.setKitHihatMissing(true);
    expect(view.setKitHihatMissing).toHaveBeenCalledWith(true);
    wrapped.setLocked(true);
    expect(view.setLocked).toHaveBeenCalledWith(true);
  });
});

describe('MetronomeController for lessons', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('lock plays the lesson tempo and shows it', () => {
    const t = setup({ bpm: 120, meter: '6/8', sound: 'cowbell', volume: 0.5 });
    t.metronome.audioReady();
    t.metronome.lock({ bpm: 90, meter: '4/4' });
    expect(t.view.setLocked).toHaveBeenLastCalledWith(true);
    expect(t.view.setSettings).toHaveBeenLastCalledWith({ bpm: 90, meter: '4/4', sound: 'cowbell', volume: 0.5 });
    t.metronome.start();
    expect(t.engine.startMetronome).toHaveBeenLastCalledWith({ bpm: 90, beatsPerBar: 4, sound: 'cowbell', volume: 0.5 });
    expect(t.metronome.running).toBe(true);
    t.metronome.stop();
    expect(t.metronome.running).toBe(false);
    expect(t.engine.stopMetronome).toHaveBeenCalledTimes(1);
  });

  it('while locked, tempo and meter changes are ignored but the sound changes and is saved', () => {
    const t = setup();
    t.metronome.audioReady();
    t.metronome.lock({ bpm: 90, meter: '4/4' });
    t.metronome.start();
    t.metronome.update({ bpm: 200, meter: '3/4', sound: 'beep' });
    expect(t.engine.startMetronome).toHaveBeenLastCalledWith({ bpm: 90, beatsPerBar: 4, sound: 'beep', volume: DEFAULT_METRONOME.volume });
    expect(t.view.setSettings).toHaveBeenLastCalledWith({ bpm: 90, meter: '4/4', sound: 'beep', volume: DEFAULT_METRONOME.volume });
    expect(t.saved[t.saved.length - 1]).toEqual({ ...DEFAULT_METRONOME, sound: 'beep' });
  });

  it("unlock brings back the user's own tempo and meter, and the lock is never saved", () => {
    const t = setup({ bpm: 132, meter: '3/4', sound: 'click', volume: 0.7 });
    t.metronome.lock({ bpm: 90, meter: '4/4' });
    t.metronome.update({ volume: 0.2 });
    t.metronome.lock(null);
    expect(t.view.setLocked).toHaveBeenLastCalledWith(false);
    expect(t.view.setSettings).toHaveBeenLastCalledWith({ bpm: 132, meter: '3/4', sound: 'click', volume: 0.2 });
    expect(t.metronome.settings).toEqual({ bpm: 132, meter: '3/4', sound: 'click', volume: 0.2 });
    for (const s of t.saved) expect(s.bpm).toBe(132);
  });

  it('onStart fires with the time the engine started, not when start was asked for, if the audio was busy', () => {
    const t = setup();
    const starts: number[] = [];
    t.metronome.onStart((at) => starts.push(at));
    jest.setSystemTime(1000);
    t.metronome.start();
    expect(starts).toEqual([]);
    jest.setSystemTime(5000);
    t.metronome.audioReady();
    expect(starts).toEqual([5000]);
  });

  it('onHalt fires on audioBusy and stop while running, and can be removed', () => {
    const t = setup();
    let halts = 0;
    const off = t.metronome.onHalt(() => halts++);
    t.metronome.audioReady();
    t.metronome.stop();
    expect(halts).toBe(0);
    t.metronome.start();
    t.metronome.audioBusy();
    expect(halts).toBe(1);
    t.metronome.audioReady();
    t.metronome.stop();
    expect(halts).toBe(2);
    off();
    t.metronome.start();
    t.metronome.stop();
    expect(halts).toBe(2);
  });
});
