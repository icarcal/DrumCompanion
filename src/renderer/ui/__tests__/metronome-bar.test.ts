import { MetronomeBar, metronomeKey } from '../metronome-bar';
import { DEFAULT_METRONOME } from '../../metronome/metronome-settings';

function setup() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handlers = { toggle: jest.fn(), update: jest.fn(), tap: jest.fn() };
  const bar = new MetronomeBar(host, handlers);
  bar.setSettings(DEFAULT_METRONOME);
  const q = <T extends Element>(sel: string) => host.querySelector(sel) as T;
  return { host, bar, handlers, q };
}

const key = (k: string, target: EventTarget = document.body, repeat = false): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key: k, repeat });
  Object.defineProperty(e, 'target', { value: target });
  return e;
};

describe('MetronomeBar', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows the controls in order: start, tempo, slower, faster, tap, lights, sound, beats per bar, volume, more', () => {
    const { host } = setup();
    const order = [...host.querySelectorAll('[data-part]')].map((e) => (e as HTMLElement).dataset.part);
    expect(order).toEqual(['toggle', 'bpm', 'slower', 'faster', 'tap', 'lights', 'sound', 'meter', 'volume', 'more']);
  });

  it('the start button follows the running state', () => {
    const { bar, q, handlers } = setup();
    const toggle = q<HTMLButtonElement>('[data-part="toggle"]');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Start metronome');
    bar.setRunning(true);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Stop metronome');
    toggle.click();
    expect(handlers.toggle).toHaveBeenCalledTimes(1);
  });

  it('slower and faster move the tempo by 1 BPM', () => {
    const { q, handlers } = setup();
    q<HTMLButtonElement>('[data-part="slower"]').click();
    expect(handlers.update).toHaveBeenLastCalledWith({ bpm: 99 });
    q<HTMLButtonElement>('[data-part="faster"]').click();
    expect(handlers.update).toHaveBeenLastCalledWith({ bpm: 101 });
  });

  it('a typed tempo applies on Enter or when leaving the field, never while typing', () => {
    const { bar, q, handlers } = setup();
    const input = q<HTMLInputElement>('[data-part="bpm"]');
    input.value = '1';
    input.dispatchEvent(new Event('input'));
    expect(handlers.update).not.toHaveBeenCalled();
    input.value = '120';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(handlers.update).toHaveBeenLastCalledWith({ bpm: 120 });
    input.value = '999';
    input.dispatchEvent(new Event('change'));
    expect(handlers.update).toHaveBeenLastCalledWith({ bpm: 300 });
    bar.setSettings({ ...DEFAULT_METRONOME, bpm: 300 });
    expect(input.value).toBe('300');
  });

  it('a tempo that is not a number puts the current tempo back', () => {
    const { q, handlers } = setup();
    const input = q<HTMLInputElement>('[data-part="bpm"]');
    input.value = 'abc';
    input.dispatchEvent(new Event('change'));
    expect(handlers.update).not.toHaveBeenCalled();
    expect(input.value).toBe('100');
  });

  it('tap, sound, beats per bar and volume reach the handlers', () => {
    const { q, handlers } = setup();
    q<HTMLButtonElement>('[data-part="tap"]').click();
    expect(handlers.tap).toHaveBeenCalledTimes(1);
    const sound = q<HTMLSelectElement>('[data-part="sound"]');
    expect([...sound.options].map((o) => o.textContent)).toEqual(['Click', 'Woodblock', 'Cowbell', 'Beep', 'Kit hi-hat']);
    sound.value = 'cowbell';
    sound.dispatchEvent(new Event('change'));
    expect(handlers.update).toHaveBeenLastCalledWith({ sound: 'cowbell' });
    const meter = q<HTMLSelectElement>('[data-part="meter"]');
    expect([...meter.options].map((o) => o.value)).toEqual(['2/4', '3/4', '4/4', '5/4', '6/8', '7/8']);
    meter.value = '6/8';
    meter.dispatchEvent(new Event('change'));
    expect(handlers.update).toHaveBeenLastCalledWith({ meter: '6/8' });
    const volume = q<HTMLInputElement>('[data-part="volume"]');
    volume.value = '40';
    volume.dispatchEvent(new Event('input'));
    expect(handlers.update).toHaveBeenLastCalledWith({ volume: 0.4 });
  });

  it('has one light per beat of the bar, beat 1 marked, and lights the current beat', () => {
    const { bar, host } = setup();
    const lights = () => [...host.querySelectorAll('.metro-light')];
    expect(lights()).toHaveLength(4);
    bar.setSettings({ ...DEFAULT_METRONOME, meter: '7/8' });
    expect(lights()).toHaveLength(7);
    expect(lights().map((l) => l.classList.contains('first'))).toEqual([true, false, false, false, false, false, false]);
    bar.showBeat(2);
    expect(lights().map((l) => l.classList.contains('on'))).toEqual([false, false, true, false, false, false, false]);
    bar.showBeat(null);
    expect(lights().some((l) => l.classList.contains('on'))).toBe(false);
  });

  it('explains when the kit has no closed hi-hat', () => {
    const { bar, q } = setup();
    const hat = q<HTMLSelectElement>('[data-part="sound"]').querySelector('option[value="kit-hihat"]') as HTMLOptionElement;
    bar.setKitHihatMissing(true);
    expect(hat.title).toBe('This kit has no closed hi-hat, so Kit hi-hat plays Click.');
    bar.setKitHihatMissing(false);
    expect(hat.title).toBe('');
  });

  it('the more button opens and closes the extra controls', () => {
    const { host, q } = setup();
    const more = q<HTMLButtonElement>('[data-part="more"]');
    more.click();
    expect(host.querySelector('.metronome-bar')!.classList.contains('more-open')).toBe(true);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    more.click();
    expect(host.querySelector('.metronome-bar')!.classList.contains('more-open')).toBe(false);
  });
});

describe('metronomeKey', () => {
  it('M toggles, but not while typing in a field or on key repeat', () => {
    expect(metronomeKey(key('m'))).toBe(true);
    expect(metronomeKey(key('M'))).toBe(true);
    expect(metronomeKey(key('a'))).toBe(false);
    expect(metronomeKey(key('m', document.createElement('input')))).toBe(false);
    expect(metronomeKey(key('m', document.createElement('select')))).toBe(false);
    expect(metronomeKey(key('m', document.createElement('button')))).toBe(false);
    expect(metronomeKey(key('m', document.body, true))).toBe(false);
  });

  it('locked disables tempo, tap and meter only', () => {
    const { bar, q } = setup();
    const parts = (names: string[]) => names.map((n) => q<HTMLInputElement>(`[data-part="${n}"]`).disabled);
    bar.setLocked(true);
    expect(parts(['bpm', 'slower', 'faster', 'tap', 'meter'])).toEqual([true, true, true, true, true]);
    expect(parts(['toggle', 'sound', 'volume'])).toEqual([false, false, false]);
    bar.setLocked(false);
    expect(parts(['bpm', 'slower', 'faster', 'tap', 'meter'])).toEqual([false, false, false, false, false]);
  });
});
