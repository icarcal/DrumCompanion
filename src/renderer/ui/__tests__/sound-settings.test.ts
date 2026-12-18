import { DEFAULT_SOUND_SETTINGS, SoundSettings, SoundSettingsValues } from '../sound-settings';

const KITS = [
  { id: 'avl-black-pearl', name: 'AVL Black Pearl', credits: 'AVL credits' },
  { id: 'salamander', name: 'Salamander Drumkit', credits: 'Salamander credits' },
];

function setup(kits = KITS, values: SoundSettingsValues = { ...DEFAULT_SOUND_SETTINGS, pieces: {} }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const settings = new SoundSettings(container, kits, values);
  settings.render();
  const onChange = jest.fn();
  settings.onChange(onChange);
  return { container, settings, onChange };
}

function slide(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('SoundSettings', () => {
  it('has the default values', () => {
    expect(DEFAULT_SOUND_SETTINGS).toEqual({ kitId: null, master: 0.8, pieces: {}, hihatThreshold: 64, outputDeviceId: null });
  });

  it('lists kits in picker', () => {
    const { container, onChange } = setup(KITS, { ...DEFAULT_SOUND_SETTINGS, kitId: 'salamander' });
    const select = container.querySelector<HTMLSelectElement>('select.kit-select')!;
    expect(Array.from(select.options).map((o) => [o.value, o.textContent])).toEqual([
      ['avl-black-pearl', 'AVL Black Pearl'],
      ['salamander', 'Salamander Drumkit'],
    ]);
    expect(select.value).toBe('salamander');
    select.value = 'avl-black-pearl';
    select.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ kitId: 'avl-black-pearl' }));
  });

  it('shows fetch-kits message when no kits', () => {
    const { container } = setup([]);
    expect(container.querySelector('select.kit-select')).toBeNull();
    expect(container.querySelector('.sound-no-kits')!.textContent).toBe('No kits found: run npm run fetch-kits');
    expect(container.querySelector('.sound-no-kits code')!.textContent).toBe('npm run fetch-kits');
  });

  it('changing master emits values', () => {
    const { container, onChange } = setup();
    const master = container.querySelector<HTMLInputElement>('input.master-volume')!;
    expect(master.value).toBe('80');
    slide(master, '50');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ master: 0.5 }));
  });

  it('per-piece volume emits values', () => {
    const { container, onChange } = setup();
    const snare = container.querySelector<HTMLInputElement>('input[data-piece="snare"]')!;
    expect(snare.value).toBe('100');
    slide(snare, '25');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ pieces: { snare: 0.25 } }));
  });

  it('threshold slider emits 0..127', () => {
    const { container, onChange } = setup();
    const threshold = container.querySelector<HTMLInputElement>('input.hihat-threshold')!;
    expect(threshold.min).toBe('0');
    expect(threshold.max).toBe('127');
    expect(threshold.value).toBe('64');
    slide(threshold, '127');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hihatThreshold: 127 }));
    slide(threshold, '0');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ hihatThreshold: 0 }));
  });

  it('setLoading shows percent', () => {
    const { container, settings } = setup();
    settings.setLoading({ loaded: 21, total: 50 });
    const status = container.querySelector<HTMLElement>('.sound-loading')!;
    expect(status.hidden).toBe(false);
    expect(status.textContent).toContain('42%');
    settings.setLoading(null);
    expect(status.hidden).toBe(true);
  });

  it('setError shows message', () => {
    const { container, settings } = setup();
    settings.setError('Failed to load kit mapping: x');
    const error = container.querySelector<HTMLElement>('.sound-error')!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('Failed to load kit mapping: x');
    settings.setError(null);
    expect(error.hidden).toBe(true);
  });

  it('Run pad setup again calls onRunSetup', () => {
    const { container, settings } = setup();
    const cb = jest.fn();
    settings.onRunSetup(cb);
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Run pad setup again')!;
    button.click();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('credits rendered', () => {
    const { container, settings } = setup();
    settings.setCredits('Samples by AVL Drumkits, CC-BY-SA');
    const credits = container.querySelector<HTMLElement>('.sound-credits')!;
    expect(credits.hidden).toBe(false);
    expect(credits.textContent).toBe('Samples by AVL Drumkits, CC-BY-SA');
    settings.setCredits(null);
    expect(credits.hidden).toBe(true);
  });

  it('keeps status elements across render()', () => {
    const { container, settings } = setup();
    settings.setError('boom');
    settings.render();
    expect(container.querySelector('.sound-error')!.textContent).toBe('boom');
  });
});

describe('SoundSettings output device', () => {
  const DEVICES = [
    { id: 'a', label: 'Speakers' },
    { id: 'b', label: 'Headphones' },
  ];
  const flush = () => new Promise((r) => setTimeout(r, 0));

  async function setupDev(outputDeviceId: string | null = null, devices = DEVICES) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const list = jest.fn(async () => devices);
    const settings = new SoundSettings(container, KITS, { ...DEFAULT_SOUND_SETTINGS, pieces: {}, outputDeviceId }, list);
    settings.render();
    const onChange = jest.fn();
    settings.onChange(onChange);
    await flush();
    const select = () => container.querySelector<HTMLSelectElement>('select.output-select')!;
    return { container, settings, onChange, list, select };
  }

  it('lists System default first, then devices, with a hint', async () => {
    const { container, select } = await setupDev();
    expect(Array.from(select().options).map((o) => [o.value, o.textContent])).toEqual([
      ['default', 'System default'],
      ['a', 'Speakers'],
      ['b', 'Headphones'],
    ]);
    expect(container.querySelector('.output-hint')!.textContent).toBe(
      'Pick the device you listen on. Wired headphones or a fast output lower the delay; watch the Latency readout.',
    );
  });

  it('emits outputDeviceId on change (null for default)', async () => {
    const { select, onChange } = await setupDev();
    select().value = 'b';
    select().dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ outputDeviceId: 'b' }));
    select().value = 'default';
    select().dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ outputDeviceId: null }));
  });

  it('selects the saved device when present', async () => {
    const { select, container } = await setupDev('b');
    expect(select().value).toBe('b');
    expect(container.querySelector<HTMLElement>('.output-missing')!.hidden).toBe(true);
  });

  it('shows System default and a note when the saved device is missing', async () => {
    const { select, container } = await setupDev('gone');
    expect(select().value).toBe('default');
    const note = container.querySelector<HTMLElement>('.output-missing')!;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe('Saved device not connected');
  });

  it('refreshes on devicechange', async () => {
    const devices: { id: string; label: string }[] = [...DEVICES];
    const target = new EventTarget();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: target });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const settings = new SoundSettings(container, KITS, { ...DEFAULT_SOUND_SETTINGS, pieces: {}, outputDeviceId: 'c' }, async () => [...devices]);
    settings.render();
    await flush();
    expect(container.querySelector<HTMLElement>('.output-missing')!.hidden).toBe(false);
    devices.push({ id: 'c', label: 'USB' });
    target.dispatchEvent(new Event('devicechange'));
    await flush();
    const select = container.querySelector<HTMLSelectElement>('select.output-select')!;
    expect(select.options).toHaveLength(4);
    expect(select.value).toBe('c');
    expect(container.querySelector<HTMLElement>('.output-missing')!.hidden).toBe(true);
    delete (navigator as unknown as Record<string, unknown>).mediaDevices;
  });

  it('keeps System default only when listing fails', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const settings = new SoundSettings(container, KITS, { ...DEFAULT_SOUND_SETTINGS, pieces: {} }, async () => { throw new Error('x'); });
    settings.render();
    await flush();
    expect(container.querySelectorAll('select.output-select option')).toHaveLength(1);
  });
});
