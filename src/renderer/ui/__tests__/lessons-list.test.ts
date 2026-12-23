import { DEFAULT_PROGRESS, recordTry } from '../../lessons/lesson-progress';
import type { TryGrade } from '../../lessons/grader';
import { LessonsList } from '../lessons-list';

const pass = { passed: true, onTime: 0.97 } as TryGrade;

function setup() {
  const root = document.createElement('div');
  const toggleHost = document.createElement('div');
  document.body.append(root, toggleHost);
  const h = { pick: jest.fn(), setHandCheck: jest.fn(), setLeftPad: jest.fn() };
  const list = new LessonsList(root, toggleHost, h);
  return { root, toggleHost, list, h };
}

describe('LessonsList', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('adds a Lessons button that opens and closes the list', () => {
    const { toggleHost, list, root } = setup();
    const opened = jest.fn();
    list.onOpen(opened);
    const btn = toggleHost.querySelector('button')!;
    expect(btn.textContent).toBe('Lessons');
    btn.click();
    expect(list.isOpen).toBe(true);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.lessons-drawer')!.classList.contains('open')).toBe(true);
    btn.click();
    expect(list.isOpen).toBe(false);
  });

  it('groups by family in order', () => {
    const { root, list } = setup();
    list.render(DEFAULT_PROGRESS);
    expect([...root.querySelectorAll('.lessons-family h3')].map((e) => e.textContent)).toEqual(['Rolls', 'Diddles', 'Flams', 'Drags']);
    expect(root.querySelectorAll('.lessons-rudiment')).toHaveLength(12);
    const flamTap = root.querySelector('[data-rudiment="flam-tap"]')!;
    expect(flamTap.querySelector('.lessons-sticking')!.textContent).toBe('lR R rL L');
  });

  it('fills passed dots and shows the best score', () => {
    const { root, list } = setup();
    list.render(recordTry(DEFAULT_PROGRESS, 'flam', 1, pass));
    const dots = [...root.querySelectorAll<HTMLButtonElement>('[data-rudiment="flam"] [data-step]')];
    expect(dots).toHaveLength(6);
    expect(dots.map((d) => d.classList.contains('passed'))).toEqual([false, true, false, false, false, false]);
    expect(dots[1].title).toBe('Step 2: best 97%');
    expect(dots[0].title).toBe('Step 1');
  });

  it('the name picks the suggested step and a dot picks its step, closing the list', () => {
    const { root, list, h } = setup();
    list.render(recordTry(DEFAULT_PROGRESS, 'drag', 0, pass));
    list.open();
    root.querySelector<HTMLButtonElement>('[data-rudiment="drag"] .lessons-name')!.click();
    expect(h.pick).toHaveBeenLastCalledWith('drag', 1);
    expect(list.isOpen).toBe(false);
    root.querySelector<HTMLButtonElement>('[data-rudiment="flam"] [data-step="4"]')!.click();
    expect(h.pick).toHaveBeenLastCalledWith('flam', 4);
  });

  it('the hand check and left pad call their handlers', () => {
    const { root, list, h } = setup();
    list.render({ ...DEFAULT_PROGRESS, handCheck: true, leftPad: 'ride' });
    const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const pad = root.querySelector<HTMLSelectElement>('select')!;
    expect(box.checked).toBe(true);
    expect(pad.value).toBe('ride');
    expect([...pad.options].map((o) => o.textContent)).toEqual(['High tom', 'Mid tom', 'Low tom', 'Ride', 'Crash']);
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(h.setHandCheck).toHaveBeenLastCalledWith(false);
    pad.value = 'tom-low';
    pad.dispatchEvent(new Event('change'));
    expect(h.setLeftPad).toHaveBeenLastCalledWith('tom-low');
  });
});
