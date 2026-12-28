import { EngineController, ControllerUi, NativeEngineLike, WebEngineLike } from '../engine-controller';
import { NativeEngineError, NativeFailure } from '../native-audio-engine';
import { DEFAULT_SOUND_SETTINGS, SoundSettingsValues } from '../../ui/sound-settings';
import type { AudioEngine } from '../audio-engine';

const WEB_DEVICES = [
  { id: 'chromium-hecate', label: 'Speakers (HECATE G1500 BAR)' },
  { id: 'chromium-usb', label: 'Speakers (USB Advanced Audio Device)' },
];

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function baseEngine(name: string) {
  let kit: string | null = null;
  return {
    name,
    loadKit: jest.fn(async (id: string, onProgress?: (p: { loaded: number; total: number }) => void) => {
      onProgress?.({ loaded: 1, total: 1 });
      kit = id;
    }),
    play: jest.fn(),
    setMasterVolume: jest.fn(),
    setPlayAlong: jest.fn(),
    setPieceVolume: jest.fn(),
    currentKitId: jest.fn(() => kit),
    currentCredits: jest.fn(() => (kit ? `credits ${kit}` : null)),
    outputLatencyMs: jest.fn(() => null),
    setOutputDevice: jest.fn(async (_id: string | null) => {}),
    listOutputDevices: jest.fn(async () => [] as { id: string; label: string }[]),
    release: jest.fn(async () => {
      kit = null;
    }),
    dropKit: () => {
      kit = null;
    },
  };
}

function setup(opts: { values?: Partial<SoundSettingsValues>; native?: boolean; available?: boolean; supported?: boolean } = {}) {
  const web = { ...baseEngine('web'), acquire: jest.fn() };
  web.listOutputDevices.mockResolvedValue(WEB_DEVICES);
  let failureCb: ((f: NativeFailure) => void) | null = null;
  let deviceChangeCb: (() => void) | null = null;
  const native = {
    ...baseEngine('native'),
    start: jest.fn(async (_mode: 'shared' | 'exclusive', _device: string | null) => ({})),
    openedDevice: jest.fn((): string | null => 'Speakers (HECATE G1500 BAR)'),
    onFailure: jest.fn((cb: (f: NativeFailure) => void) => {
      failureCb = cb;
    }),
    onDeviceChange: jest.fn((cb: () => void) => {
      deviceChangeCb = cb;
    }),
  };
  let values: SoundSettingsValues = { ...DEFAULT_SOUND_SETTINGS, pieces: {}, kitId: 'kit-a', ...opts.values };
  const saved: SoundSettingsValues[] = [];
  const ui: jest.Mocked<ControllerUi> = {
    setEngineBusy: jest.fn(),
    setActiveEngine: jest.fn(),
    setOutputDeviceId: jest.fn(),
    setError: jest.fn(),
    setCredits: jest.fn(),
    setLoading: jest.fn(),
  };
  const resetLatency = jest.fn();
  const controller = new EngineController({
    web: web as unknown as WebEngineLike,
    native: opts.native === false ? null : (native as unknown as NativeEngineLike),
    nativeStatus: () => (opts.supported === false ? 'unsupported' : opts.available === false ? 'missing' : 'ready'),
    ui: () => ui,
    values: () => values,
    updateValues: (patch) => {
      values = { ...values, ...patch };
      saved.push(values);
    },
    resetLatency,
  });
  return {
    controller,
    web,
    native,
    ui,
    saved,
    resetLatency,
    values: () => values,
    setValues: (patch: Partial<SoundSettingsValues>) => {
      values = { ...values, ...patch };
    },
    fail: (f: NativeFailure) => failureCb!(f),
    deviceChange: () => deviceChangeCb!(),
  };
}

const order = (fn: jest.Mock, i = 0) => fn.mock.invocationCallOrder[i];

describe('EngineController', () => {
  it('startup in Standard: re-acquires Web Audio, applies the device, volumes and kit', async () => {
    const t = setup({ values: { outputDeviceId: 'chromium-usb' } });
    await t.controller.switchEngine('standard');
    expect(t.web.acquire).toHaveBeenCalled();
    expect(t.web.release).not.toHaveBeenCalled();
    expect(t.web.setOutputDevice).toHaveBeenCalledWith('chromium-usb');
    expect(t.web.setMasterVolume).toHaveBeenLastCalledWith(DEFAULT_SOUND_SETTINGS.master);
    expect(t.web.setPieceVolume).toHaveBeenCalledWith('snare', 1);
    expect(t.web.loadKit).toHaveBeenCalledWith('kit-a', expect.any(Function));
    expect(t.ui.setLoading).toHaveBeenLastCalledWith(null);
    expect(t.ui.setCredits).toHaveBeenLastCalledWith('credits kit-a');
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith('standard', null, null);
    expect(t.ui.setEngineBusy.mock.calls).toEqual([
      [true, false],
      [false, false],
    ]);
    expect(t.controller.audio).toBe(t.web);
  });

  it('Standard → Low latency: releases Web Audio first, opens the same device by name, persists it, reloads the kit', async () => {
    const t = setup({ values: { outputDeviceId: 'chromium-hecate' } });
    await t.controller.switchEngine('standard');
    await t.controller.switchEngine('low');
    expect(order(t.web.release)).toBeLessThan(order(t.native.start));
    expect(t.native.start).toHaveBeenCalledWith('shared', 'Speakers (HECATE G1500 BAR)');
    expect(t.values().outputDeviceId).toBe('Speakers (HECATE G1500 BAR)');
    expect(t.saved[t.saved.length - 1].outputDeviceId).toBe('Speakers (HECATE G1500 BAR)');
    expect(t.ui.setOutputDeviceId).toHaveBeenLastCalledWith('Speakers (HECATE G1500 BAR)');
    expect(t.native.loadKit).toHaveBeenCalledWith('kit-a', expect.any(Function));
    expect(t.native.setMasterVolume).toHaveBeenLastCalledWith(DEFAULT_SOUND_SETTINGS.master);
    expect(t.native.setPlayAlong).toHaveBeenLastCalledWith(DEFAULT_SOUND_SETTINGS.playAlong);
    expect(t.controller.audio).toBe(t.native);
    expect(t.controller.activeMode).toBe('low');
    expect(t.resetLatency).toHaveBeenCalled();
  });

  it('Low latency → Ultra low keeps the loaded samples (no kit reload)', async () => {
    const t = setup();
    await t.controller.switchEngine('low');
    await t.controller.switchEngine('ultra');
    expect(t.native.start).toHaveBeenLastCalledWith('exclusive', null);
    expect(t.native.loadKit).toHaveBeenCalledTimes(1);
    expect(t.native.release).not.toHaveBeenCalled();
  });

  it('native → Standard: shuts the native engine down before Web Audio comes back, and maps the device back', async () => {
    const t = setup({ values: { outputDeviceId: 'Speakers (USB Advanced Audio Device)' } });
    await t.controller.switchEngine('low');
    await t.controller.switchEngine('standard');
    expect(order(t.native.release)).toBeLessThan(order(t.web.acquire));
    expect(t.values().outputDeviceId).toBe('chromium-usb');
    expect(t.web.setOutputDevice).toHaveBeenLastCalledWith('chromium-usb');
    expect(t.web.loadKit).toHaveBeenCalledWith('kit-a', expect.any(Function));
    expect(t.controller.audio).toBe(t.web);
  });

  it('Ultra low refused on the chosen device → Low latency on it, and the reason reaches the UI', async () => {
    const t = setup({ values: { outputDeviceId: 'Speakers (USB Advanced Audio Device)' } });
    t.native.start.mockImplementation(async (mode) => {
      if (mode === 'exclusive') throw new NativeEngineError('open-failed', 'device busy', 'Speakers (USB Advanced Audio Device)');
      return {};
    });
    await t.controller.switchEngine('ultra');
    expect(t.native.start.mock.calls).toEqual([
      ['exclusive', 'Speakers (USB Advanced Audio Device)'],
      ['shared', 'Speakers (USB Advanced Audio Device)'],
    ]);
    expect(t.controller.activeMode).toBe('low');
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith(
      'low',
      'Ultra low could not open Speakers (USB Advanced Audio Device): device busy. Using Low latency.',
      null,
    );
  });

  it('a missing native engine ends in Standard with the build hint', async () => {
    const t = setup({ available: false });
    await t.controller.switchEngine('ultra');
    expect(t.native.start).not.toHaveBeenCalled();
    expect(t.controller.activeMode).toBe('standard');
    expect(t.web.acquire).toHaveBeenCalled();
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith('standard', 'Native engine not built (npm run build:engine). Using Standard.', null);
  });

  it('a stale switch never commits after a newer one finished', async () => {
    const t = setup();
    const start = deferred<object>();
    t.native.start.mockReturnValueOnce(start.promise);
    const first = t.controller.switchEngine('ultra');
    await new Promise((r) => setTimeout(r, 0));
    await t.controller.switchEngine('standard');
    start.resolve({});
    await first;
    expect(t.controller.activeMode).toBe('standard');
    expect(t.controller.audio).toBe(t.web);
    expect(t.ui.setActiveEngine.mock.calls.map((c) => c[0])).toEqual(['standard']);
    expect(t.native.loadKit).not.toHaveBeenCalled();
    expect(t.ui.setEngineBusy).toHaveBeenLastCalledWith(false, false);
  });

  it('a kit change while Web Audio is released and native not yet open waits for the new engine', async () => {
    const t = setup();
    await t.controller.switchEngine('standard');
    t.web.loadKit.mockClear();
    const start = deferred<object>();
    t.native.start.mockReturnValueOnce(start.promise);
    const switching = t.controller.switchEngine('low');
    await new Promise((r) => setTimeout(r, 0));
    t.setValues({ kitId: 'kit-b' });
    await t.controller.changeKit('kit-b');
    expect(t.web.loadKit).not.toHaveBeenCalled();
    start.resolve({});
    await switching;
    expect(t.native.loadKit).toHaveBeenCalledWith('kit-b', expect.any(Function));
    expect(t.web.loadKit).not.toHaveBeenCalled();
  });

  it('a kit change when idle loads into the active engine', async () => {
    const t = setup();
    await t.controller.switchEngine('low');
    t.setValues({ kitId: 'kit-b' });
    await t.controller.changeKit('kit-b');
    expect(t.native.loadKit).toHaveBeenLastCalledWith('kit-b', expect.any(Function));
  });

  it('a crash in use falls back to Standard once per activation, with the reason', async () => {
    const t = setup();
    await t.controller.switchEngine('ultra');
    t.native.dropKit();
    t.fail('crashed');
    t.fail('crashed');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.controller.activeMode).toBe('standard');
    expect(t.native.start).toHaveBeenCalledTimes(1);
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith(
      'standard',
      'The native engine stopped unexpectedly. Using Standard; pick the mode again to retry.',
      null,
    );
    expect(t.web.loadKit).toHaveBeenCalledWith('kit-a', expect.any(Function));
  });

  it('a lost device in Ultra low steps down to Low latency', async () => {
    const t = setup();
    await t.controller.switchEngine('ultra');
    t.fail('stopped');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.controller.activeMode).toBe('low');
    expect(t.native.start).toHaveBeenLastCalledWith('shared', null);
  });

  it('a native kit load that times out falls back with the reason', async () => {
    const t = setup();
    t.native.loadKit.mockRejectedValueOnce(new NativeEngineError('timeout', 'Failed to load sample a.wav: no answer'));
    await t.controller.switchEngine('low');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.controller.activeMode).toBe('standard');
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith(
      'standard',
      'The native engine did not answer in time (Failed to load sample a.wav: no answer). Using Standard.',
      null,
    );
  });

  it('a plain kit error is shown, not a fallback', async () => {
    const t = setup();
    t.native.loadKit.mockRejectedValueOnce(new Error('Failed to load sample a.wav: load: cannot decode'));
    await t.controller.switchEngine('low');
    expect(t.controller.activeMode).toBe('low');
    expect(t.ui.setError).toHaveBeenLastCalledWith('Failed to load sample a.wav: load: cannot decode');
  });

  it('output device change in Ultra low that fails steps down to Low latency on that device', async () => {
    const t = setup();
    await t.controller.switchEngine('ultra');
    t.native.setOutputDevice.mockRejectedValueOnce(new NativeEngineError('open-failed', 'busy', 'Headphones'));
    t.setValues({ outputDeviceId: 'Headphones' });
    await t.controller.setOutputDevice('Headphones');
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(t.controller.activeMode).toBe('low');
    expect(t.native.start).toHaveBeenLastCalledWith('shared', 'Headphones');
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith('low', 'Ultra low could not open Headphones: busy. Using Low latency.', null);
  });

  it('a recoverable device error is shown and resets the latency readout', async () => {
    const t = setup();
    await t.controller.switchEngine('standard');
    t.resetLatency.mockClear();
    t.web.setOutputDevice.mockRejectedValueOnce(new Error('NotFoundError'));
    await t.controller.setOutputDevice('chromium-usb');
    expect(t.ui.setError).toHaveBeenLastCalledWith('Could not switch to that output device; using the system default.');
    expect(t.resetLatency).toHaveBeenCalled();
  });

  it('native device changes (rerouted/started) reset the latency readout', async () => {
    const t = setup();
    t.resetLatency.mockClear();
    t.deviceChange();
    expect(t.resetLatency).toHaveBeenCalled();
  });

  it('releases the busy lock at commit, not after the whole kit load', async () => {
    const t = setup();
    const load = deferred<void>();
    t.native.loadKit.mockReturnValueOnce(load.promise);
    const switching = t.controller.switchEngine('low');
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    expect(t.native.loadKit).toHaveBeenCalled();
    expect(t.ui.setEngineBusy).toHaveBeenLastCalledWith(false, false);
    expect(t.controller.isBusy()).toBe(false);
    expect(t.ui.setEngineBusy.mock.calls[0]).toEqual([true, true]);
    load.resolve();
    await switching;
  });

  it('a kit change during the kit load of a switch loads the new kit into the new engine', async () => {
    const t = setup();
    const load = deferred<void>();
    t.native.loadKit.mockReturnValueOnce(load.promise);
    const switching = t.controller.switchEngine('low');
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    t.setValues({ kitId: 'kit-b' });
    await t.controller.changeKit('kit-b');
    expect(t.native.loadKit).toHaveBeenLastCalledWith('kit-b', expect.any(Function));
    expect(t.web.loadKit).not.toHaveBeenCalled();
    load.resolve();
    await switching;
  });

  it('switching away during a long native kit load is possible and quiet', async () => {
    const t = setup();
    t.native.loadKit.mockImplementationOnce(() => new Promise(() => {}));
    void t.controller.switchEngine('low');
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    await t.controller.switchEngine('standard');
    expect(t.controller.activeMode).toBe('standard');
    expect(t.native.release).toHaveBeenCalled();
    expect(t.web.loadKit).toHaveBeenCalledWith('kit-a', expect.any(Function));
  });

  it('names the device Ultra low has taken over', async () => {
    const t = setup();
    await t.controller.switchEngine('ultra');
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith('ultra', null, 'Speakers (HECATE G1500 BAR)');
    await t.controller.switchEngine('low');
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith('low', null, null);
  });

  describe('audio hooks for the metronome', () => {
    function hooks(t: ReturnType<typeof setup>) {
      const log: string[] = [];
      t.controller.onAudioBusy(() => log.push(`busy:${t.controller.activeMode}`));
      t.controller.onAudioReady(() => log.push(`ready:${t.controller.activeMode}`));
      t.controller.onAudioFailed(() => log.push('failed'));
      return log;
    }

    it('a switch says busy before the old engine goes and ready once the new one has its kit', async () => {
      const t = setup();
      const log = hooks(t);
      await t.controller.switchEngine('standard');
      await t.controller.switchEngine('low');
      expect(log).toEqual(['busy:standard', 'busy:standard', 'ready:standard', 'busy:standard', 'busy:low', 'ready:low']);
    });

    it('a switch that keeps the kit is ready without a kit load', async () => {
      const t = setup();
      await t.controller.switchEngine('low');
      const log = hooks(t);
      await t.controller.switchEngine('ultra');
      expect(log).toEqual(['busy:low', 'ready:ultra']);
    });

    it('an output change in a native mode says busy, then ready, because reopening the device stops the click', async () => {
      const t = setup();
      await t.controller.switchEngine('low');
      const log = hooks(t);
      await t.controller.setOutputDevice('Headphones');
      expect(log).toEqual(['busy:low', 'ready:low']);
    });

    it('an output change in Standard keeps the click running, so it says nothing', async () => {
      const t = setup();
      await t.controller.switchEngine('standard');
      const log = hooks(t);
      await t.controller.setOutputDevice('headphones-id');
      expect(log).toEqual([]);
    });

    it('every output change says the output changed, in every mode, because the delay to the ears changes', async () => {
      const t = setup();
      const changed = jest.fn();
      t.controller.onOutputChange(changed);
      await t.controller.switchEngine('standard');
      await t.controller.setOutputDevice('headphones-id');
      expect(changed).toHaveBeenCalledTimes(1);
      await t.controller.switchEngine('low');
      await t.controller.setOutputDevice('Headphones');
      expect(changed).toHaveBeenCalledTimes(2);
    });

    it('a kit change says busy, then ready after the new kit is in', async () => {
      const t = setup();
      await t.controller.switchEngine('low');
      const log = hooks(t);
      t.setValues({ kitId: 'kit-b' });
      await t.controller.changeKit('kit-b');
      expect(log).toEqual(['busy:low', 'ready:low']);
    });

    it('a plain kit error still ends ready: the engine works without the kit', async () => {
      const t = setup();
      await t.controller.switchEngine('low');
      const log = hooks(t);
      t.native.loadKit.mockRejectedValueOnce(new Error('Failed to load sample a.wav: load: cannot decode'));
      t.setValues({ kitId: 'kit-b' });
      await t.controller.changeKit('kit-b');
      expect(log).toEqual(['busy:low', 'ready:low']);
    });

    it('a native failure says failed once, before the fallback', async () => {
      const t = setup();
      await t.controller.switchEngine('ultra');
      const log = hooks(t);
      t.fail('crashed');
      t.fail('crashed');
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      expect(log[0]).toBe('failed');
      expect(log.filter((l) => l === 'failed')).toHaveLength(1);
      expect(log[log.length - 1]).toBe('ready:standard');
    });
  });

  it('on an unsupported system the native modes say what they need', async () => {
    const t = setup({ supported: false });
    await t.controller.switchEngine('low');
    expect(t.native.start).not.toHaveBeenCalled();
    expect(t.ui.setActiveEngine).toHaveBeenLastCalledWith('standard', 'Low latency modes need Windows or macOS. Using Standard.', null);
  });
});
