import { DEFAULT_SOUND_SETTINGS, SoundSettings, SoundSettingsValues, parseSoundSettings } from '../sound-settings';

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
    expect(DEFAULT_SOUND_SETTINGS).toEqual({
      kitId: null,
      master: 0.8,
      playAlong: false,
      pieces: {},
      hihatThreshold: 64,
      outputDeviceId: null,
      audioEngine: 'standard',
    });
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

  it.each(['input.master-volume', 'input[data-piece="snare"]'])('shows the volume of %s in percent and follows the slider', (selector) => {
    const { container } = setup();
    const input = container.querySelector<HTMLInputElement>(selector)!;
    const readout = input.closest('.sound-row')!.querySelector('.volume-readout')!;
    expect(readout.textContent).toBe(`${input.value}%`);
    slide(input, '35');
    expect(readout.textContent).toBe('35%');
    expect(input.getAttribute('aria-valuetext')).toBe('35%');
  });

  it('play along switch shows the saved value and emits changes', () => {
    const { container, onChange } = setup(KITS, { ...DEFAULT_SOUND_SETTINGS, playAlong: true });
    const toggle = container.querySelector<HTMLButtonElement>('.play-along')!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ playAlong: false }));
    expect(parseSoundSettings({ playAlong: true }).playAlong).toBe(true);
    expect(parseSoundSettings({ playAlong: 'yes' }).playAlong).toBe(false);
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

describe('parseSoundSettings', () => {
  it('returns defaults for missing or malformed data', () => {
    expect(parseSoundSettings(undefined)).toEqual(DEFAULT_SOUND_SETTINGS);
    expect(parseSoundSettings('x')).toEqual(DEFAULT_SOUND_SETTINGS);
  });

  it('keeps a valid audio engine mode and rejects anything else', () => {
    expect(parseSoundSettings({ audioEngine: 'ultra' }).audioEngine).toBe('ultra');
    expect(parseSoundSettings({ audioEngine: 'low' }).audioEngine).toBe('low');
    expect(parseSoundSettings({ audioEngine: 'exclusive' }).audioEngine).toBe('standard');
    expect(parseSoundSettings({ audioEngine: 3 }).audioEngine).toBe('standard');
  });

  it('validates the other fields as before', () => {
    const v = parseSoundSettings({
      kitId: 'k',
      master: 7,
      hihatThreshold: 300.4,
      outputDeviceId: 'default',
      pieces: { snare: 0.5, kick: 'x', bogus: 1 },
    });
    expect(v).toEqual({ ...DEFAULT_SOUND_SETTINGS, kitId: 'k', master: 1, hihatThreshold: 127, pieces: { snare: 0.5 } });
    expect(parseSoundSettings({ outputDeviceId: 'Speakers (A)' }).outputDeviceId).toBe('Speakers (A)');
  });
});

describe('SoundSettings audio engine control', () => {
  function setupEngine(values: Partial<SoundSettingsValues> = {}) {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const settings = new SoundSettings(container, KITS, { ...DEFAULT_SOUND_SETTINGS, pieces: {}, ...values });
    settings.render();
    const onChange = jest.fn();
    const onSelect = jest.fn();
    settings.onChange(onChange);
    settings.onEngineSelect(onSelect);
    const buttons = () => Array.from(container.querySelectorAll<HTMLButtonElement>('.engine-seg button'));
    const button = (mode: string) => buttons().find((b) => b.dataset.mode === mode)!;
    const note = () => container.querySelector<HTMLElement>('.engine-note')!;
    return { container, settings, onChange, onSelect, buttons, button, note };
  }

  it('sits above the output device with Standard, Low latency and Ultra low', () => {
    const { container, buttons } = setupEngine();
    expect(buttons().map((b) => [b.dataset.mode, b.textContent])).toEqual([
      ['standard', 'Standard'],
      ['low', 'Low latency'],
      ['ultra', 'Ultra low'],
    ]);
    const rows = Array.from(container.querySelectorAll('.sound-row')).map((r) => r.firstElementChild!.textContent);
    expect(rows.indexOf('Audio engine')).toBe(rows.indexOf('Output device') - 1);
    expect(container.querySelector('.engine-seg')!.getAttribute('role')).toBe('radiogroup');
  });

  it('marks the saved mode and explains it', () => {
    const { button, note } = setupEngine({ audioEngine: 'ultra' });
    expect(button('ultra').classList.contains('on')).toBe(true);
    expect(button('ultra').getAttribute('aria-checked')).toBe('true');
    expect(button('standard').classList.contains('on')).toBe(false);
    expect(note().textContent).toBe('Takes over the output device: other sound on it (YouTube, Spotify) is muted while this is on.');
  });

  it('clicking a mode emits it, persists it and selects it', () => {
    const { button, note, onChange, onSelect } = setupEngine();
    button('low').click();
    expect(onSelect).toHaveBeenCalledWith('low');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ audioEngine: 'low' }));
    expect(button('low').classList.contains('on')).toBe(true);
    expect(note().textContent).toBe('Other apps keep playing.');
  });

  it('re-selecting the shown mode still asks for it (retry after a crash)', () => {
    const { button, onSelect, settings } = setupEngine({ audioEngine: 'ultra' });
    settings.setActiveEngine('standard', 'The native engine stopped unexpectedly.');
    button('ultra').click();
    expect(onSelect).toHaveBeenCalledWith('ultra');
  });

  it('shows the active mode and the fallback reason', () => {
    const { container, button, settings } = setupEngine({ audioEngine: 'ultra' });
    settings.setActiveEngine('low', 'Ultra low could not take over the device (busy). Using Low latency.');
    expect(button('low').classList.contains('on')).toBe(true);
    expect(button('ultra').classList.contains('on')).toBe(false);
    const reason = container.querySelector<HTMLElement>('.engine-reason')!;
    expect(reason.hidden).toBe(false);
    expect(reason.textContent).toBe('Ultra low could not take over the device (busy). Using Low latency.');
    settings.setActiveEngine('low', null);
    expect(reason.hidden).toBe(true);
  });

  const isDisabled = (b: HTMLButtonElement) => b.getAttribute('aria-disabled') === 'true';

  it('disables the native options when the engine is not built', () => {
    const { container, button, settings, onSelect } = setupEngine();
    settings.setNativeStatus('missing');
    expect(isDisabled(button('low'))).toBe(true);
    expect(isDisabled(button('ultra'))).toBe(true);
    expect(isDisabled(button('standard'))).toBe(false);
    const missing = container.querySelector<HTMLElement>('.engine-missing')!;
    expect(missing.hidden).toBe(false);
    expect(missing.textContent).toBe('Native engine not built (npm run build:engine)');
    button('low').click();
    expect(onSelect).not.toHaveBeenCalled();
    settings.setNativeStatus('ready');
    expect(isDisabled(button('low'))).toBe(false);
    expect(missing.hidden).toBe(true);
  });

  it('while switching, locks the engine control, the kit picker and the output picker but keeps focus', () => {
    const { container, buttons, button, settings, onSelect } = setupEngine();
    button('low').focus();
    settings.setEngineBusy(true);
    expect(buttons().every(isDisabled)).toBe(true);
    expect(buttons().every((b) => !b.disabled)).toBe(true);
    expect(document.activeElement).toBe(button('low'));
    expect(container.querySelector<HTMLSelectElement>('select.kit-select')!.disabled).toBe(true);
    expect(container.querySelector<HTMLSelectElement>('select.output-select')!.disabled).toBe(true);
    button('ultra').click();
    expect(onSelect).toHaveBeenCalledTimes(0);
    settings.setEngineBusy(false);
    expect(buttons().some(isDisabled)).toBe(false);
    expect(container.querySelector<HTMLSelectElement>('select.kit-select')!.disabled).toBe(false);
    expect(container.querySelector<HTMLSelectElement>('select.output-select')!.disabled).toBe(false);
  });

  it('a busy lock without lockPickers leaves the kit and output pickers usable', () => {
    const { container, buttons, settings } = setupEngine();
    settings.setEngineBusy(true, false);
    expect(buttons().every(isDisabled)).toBe(true);
    expect(container.querySelector<HTMLSelectElement>('select.kit-select')!.disabled).toBe(false);
    expect(container.querySelector<HTMLSelectElement>('select.output-select')!.disabled).toBe(false);
  });

  it('names the device Ultra low has to itself', () => {
    const { note, settings } = setupEngine({ audioEngine: 'ultra' });
    settings.setActiveEngine('ultra', null, 'Speakers (HECATE G1500 BAR)');
    expect(note().textContent).toBe(
      'Ultra low has Speakers (HECATE G1500 BAR) to itself: other sound on it (YouTube, Spotify) is muted while this is on.',
    );
    settings.setActiveEngine('low', null);
    expect(note().textContent).toBe('Other apps keep playing.');
  });

  it('hides Ultra low, its warning and its arrow-key stop where it is not offered', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const settings = new SoundSettings(container, KITS, { ...DEFAULT_SOUND_SETTINGS, pieces: {} }, undefined, undefined, [
      'standard',
      'low',
    ]);
    settings.render();
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.engine-btn'));
    expect(buttons.map((b) => b.dataset.mode)).toEqual(['standard', 'low']);
    expect(container.querySelector<HTMLElement>('.engine-warning')!.hidden).toBe(true);
    const onSelect = jest.fn();
    settings.onEngineSelect(onSelect);
    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(onSelect).toHaveBeenLastCalledWith('low');
  });

  it('on an unsupported system says what the native modes need', () => {
    const { container, button, settings } = setupEngine();
    settings.setNativeStatus('unsupported');
    expect(isDisabled(button('low'))).toBe(true);
    expect(container.querySelector<HTMLElement>('.engine-missing')!.textContent).toBe('Low latency modes need Windows or macOS');
  });

  it('is a radio group with a roving tab stop and arrow keys', () => {
    const { button, onSelect, settings } = setupEngine({ audioEngine: 'low' });
    expect(button('low').tabIndex).toBe(0);
    expect(button('standard').tabIndex).toBe(-1);
    expect(button('ultra').tabIndex).toBe(-1);
    button('low').focus();
    button('low').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onSelect).toHaveBeenLastCalledWith('ultra');
    expect(document.activeElement).toBe(button('ultra'));
    expect(button('ultra').tabIndex).toBe(0);
    button('ultra').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onSelect).toHaveBeenLastCalledWith('standard');
    settings.setNativeStatus('missing');
    button('standard').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(onSelect).toHaveBeenLastCalledWith('standard');
  });

  it('warns about Ultra low before it is picked, and announces fallback reasons', () => {
    const { container, button, note } = setupEngine();
    const warning = container.querySelector<HTMLElement>('.engine-warning')!;
    expect(warning.hidden).toBe(false);
    expect(warning.textContent).toBe('Ultra low takes over the output device: other sound on it (YouTube, Spotify) is muted while it is on.');
    expect(button('ultra').title).toBe('Takes over the output device: other sound on it (YouTube, Spotify) is muted while this is on.');
    button('ultra').click();
    expect(warning.hidden).toBe(true);
    expect(note().textContent).toContain('Takes over the output device');
    const seg = container.querySelector('.engine-seg')!;
    const described = seg.getAttribute('aria-describedby')!.split(' ');
    expect(described).toContain(note().id);
    expect(container.querySelector('.engine-reason')!.getAttribute('aria-live')).toBe('polite');
  });

  it('setOutputDeviceId swaps the saved device and refreshes the list', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let devices = [{ id: 'chromium-1', label: 'Speakers' }];
    const settings = new SoundSettings(container, KITS, { ...DEFAULT_SOUND_SETTINGS, pieces: {}, outputDeviceId: 'chromium-1' }, async () => devices);
    settings.render();
    await new Promise((r) => setTimeout(r, 0));
    devices = [{ id: 'Speakers', label: 'Speakers' }];
    await settings.setOutputDeviceId('Speakers');
    const select = container.querySelector<HTMLSelectElement>('select.output-select')!;
    expect(select.value).toBe('Speakers');
  });
});
