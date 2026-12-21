import { HitLog, TRIP_MS } from '../../timeline/timeline';
import { HitNumbers } from '../hit-numbers';
import { timelinePicker } from '../timeline-picker';
import { TimelineStrip } from '../timeline-strip';

describe('timelinePicker', () => {
  it('shows the saved mode and reports a new one once', () => {
    const picked: string[] = [];
    const root = timelinePicker('strip', (m) => picked.push(m));
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('[role=radio]')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Ring', 'Strip', 'Off']);
    expect(buttons.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    buttons[2].click();
    buttons[2].click();
    expect(picked).toEqual(['off']);
    expect(buttons[2].getAttribute('aria-checked')).toBe('true');
  });
});

describe('HitNumbers', () => {
  it('reuses one number per piece and puts it on the piece', () => {
    const host = document.createElement('div');
    const numbers = new HitNumbers(host);
    numbers.show('snare', 90, { x: 10, y: 20 });
    numbers.show('snare', 112, { x: 30, y: 40 });
    numbers.show('kick', 64, null);
    const shown = [...host.querySelectorAll<HTMLElement>('.hit-number')];
    expect(shown.map((n) => n.textContent)).toEqual(['112']);
    expect(shown[0].style.left).toBe('30px');
    expect(shown[0].style.top).toBe('40px');
  });
});

describe('TimelineStrip', () => {
  const bars: number[][] = [];
  const context = { setTransform() {}, clearRect() {}, beginPath() {}, fill() {}, roundRect: (...a: number[]) => bars.push(a), globalAlpha: 1, fillStyle: '' };
  let frames: FrameRequestCallback[] = [];
  let now = 0;

  beforeEach(() => {
    bars.length = 0;
    frames = [];
    now = 0;
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    jest.spyOn(performance, 'now').mockImplementation(() => now);
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { configurable: true, value: 800 });
    Object.defineProperty(HTMLCanvasElement.prototype, 'clientHeight', { configurable: true, value: 216 });
  });
  afterEach(() => jest.restoreAllMocks());

  const step = (): void => frames.splice(0).forEach((cb) => cb(now));

  it('draws only while it is shown and has hits', () => {
    const log = new HitLog();
    const host = document.createElement('div');
    const strip = new TimelineStrip(host, log);
    log.add('snare', 100, now);
    strip.hit('Snare', 'snare', 100);
    expect(frames).toHaveLength(0);

    strip.setVisible(true);
    expect(host.hidden).toBe(false);
    step();
    expect(bars).toHaveLength(1);
    expect(host.querySelector('.strip-velocity')!.textContent).toBe('100');
    expect(host.querySelector('.strip-piece')!.textContent).toBe('Snare');

    now = TRIP_MS / 2;
    step();
    expect(bars[1][0]).toBeLessThan(bars[0][0]);
    now = TRIP_MS + 1;
    step();
    step();
    expect(frames).toHaveLength(0);

    strip.setVisible(false);
    expect(host.hidden).toBe(true);
  });
});
