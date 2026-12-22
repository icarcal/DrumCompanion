import { BeatClock } from '../beat-clock';
import { DEFAULT_METRONOME, beatsPerBar, clampBpm, parseMetronomeSettings } from '../metronome-settings';
import { TapTempo } from '../tap-tempo';

describe('parseMetronomeSettings', () => {
  it('uses the defaults when nothing was saved', () => {
    expect(parseMetronomeSettings(undefined)).toEqual({ bpm: 100, meter: '4/4', sound: 'woodblock', volume: 0.8 });
    expect(parseMetronomeSettings('junk')).toEqual(DEFAULT_METRONOME);
  });

  it('keeps each valid field and replaces each bad one with its default', () => {
    expect(parseMetronomeSettings({ bpm: 'x', meter: '9/4', sound: 'gong', volume: 3 })).toEqual({
      bpm: 100,
      meter: '4/4',
      sound: 'woodblock',
      volume: 1,
    });
    expect(parseMetronomeSettings({ bpm: 120.4, meter: '7/8', sound: 'kit-hihat', volume: 0.25 })).toEqual({
      bpm: 120,
      meter: '7/8',
      sound: 'kit-hihat',
      volume: 0.25,
    });
    expect(parseMetronomeSettings({ bpm: 1000 }).bpm).toBe(300);
    expect(parseMetronomeSettings({ bpm: 5 }).bpm).toBe(30);
  });
});

describe('beatsPerBar and clampBpm', () => {
  it('counts the top number of the meter, 8th notes included', () => {
    expect(beatsPerBar('2/4')).toBe(2);
    expect(beatsPerBar('6/8')).toBe(6);
    expect(beatsPerBar('7/8')).toBe(7);
  });

  it('rounds and limits the tempo to 30..300', () => {
    expect(clampBpm(99.5)).toBe(100);
    expect(clampBpm(12)).toBe(30);
    expect(clampBpm(999)).toBe(300);
  });
});

describe('BeatClock', () => {
  it('computes each beat from the start, so nothing builds up', () => {
    expect(new BeatClock(10, 120).beatTime(1000)).toBe(510);
    expect(new BeatClock(0, 97).beatTime(970)).toBeCloseTo(600, 9);
  });

  it('keeps the beat that is due and applies a new tempo after it', () => {
    const clock = new BeatClock(10, 120);
    clock.retempo(180, 11.2);
    expect(clock.beatTime(3)).toBe(11.5);
    expect(clock.beatTime(4)).toBeCloseTo(11.5 + 1 / 3, 12);
    expect(clock.beatTime(6)).toBeCloseTo(12.5, 12);
  });

  it('a beat exactly at the change time is the one that keeps its place', () => {
    const clock = new BeatClock(0, 60);
    clock.retempo(120, 2);
    expect(clock.beatTime(2)).toBe(2);
    expect(clock.beatTime(3)).toBe(2.5);
  });

  it('lists the beats in a window, start included, end excluded', () => {
    const clock = new BeatClock(10, 120);
    expect(clock.beatsIn(10.4, 11.6)).toEqual([1, 2, 3]);
    expect(clock.beatsIn(10, 10.5)).toEqual([0]);
    expect(clock.beatsIn(9, 9.5)).toEqual([]);
  });
});

describe('TapTempo', () => {
  it('needs 4 taps, then gives the tempo of the taps', () => {
    const tap = new TapTempo();
    expect(tap.tap(0)).toBeNull();
    expect(tap.tap(500)).toBeNull();
    expect(tap.tap(1000)).toBeNull();
    expect(tap.tap(1500)).toBe(120);
  });

  it('averages the last 4 taps', () => {
    const tap = new TapTempo();
    [0, 1000, 2000, 3000].forEach((t) => tap.tap(t));
    expect(tap.tap(3400)).toBe(75);
  });

  it('starts a new count after a pause of over 2 seconds', () => {
    const tap = new TapTempo();
    [0, 500, 1000, 1500].forEach((t) => tap.tap(t));
    expect(tap.tap(3501)).toBeNull();
    expect(tap.tap(4001)).toBeNull();
  });

  it('limits a very slow or fast tap to 30..300 BPM', () => {
    const fast = new TapTempo();
    [0, 100, 200].forEach((t) => fast.tap(t));
    expect(fast.tap(300)).toBe(300);
    const slow = new TapTempo();
    [0, 1999, 3998].forEach((t) => slow.tap(t));
    expect(slow.tap(5997)).toBe(30);
  });
});
