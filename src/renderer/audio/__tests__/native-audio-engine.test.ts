import { HIHAT_CHOKE_GROUP } from '../kit-model';
import {
  NativeAudioEngine,
  NativeBridge,
  NativeEngineError,
  createIpcBridge,
} from '../native-audio-engine';
import type { NativeEvent, NativeIpcApi, NativeStatus } from '../../../shared/ipc';
import { velocityToGain } from '../sampler';
import { ACCENT_GAIN, BEAT_GAIN } from '../../metronome/click-samples';

const SFZ = `
<region> sample=snare/1.wav lokey=38 hikey=38 lovel=1 hivel=127
<region> sample=snare/3 b.wav lokey=40 hikey=40 lovel=1 hivel=127 volume=-6
<region> sample=hat/open.wav lokey=46 hikey=46 group=2 off_by=1
<region> sample=hat/closed.wav lokey=42 hikey=42 group=1
`;

const MAPPING = {
  id: 'a',
  name: 'Kit A',
  sfz: 'sfz dir/kit.sfz',
  credits: 'credits a',
  sounds: { 'snare:head': [38], 'snare:rim': [40], 'hihat-open:head': [46], 'hihat-closed:head': [42] },
};

function makeFetch() {
  return jest.fn(async (url: string) => {
    const body = (b: string) => ({ ok: true, status: 200, json: async () => JSON.parse(b), text: async () => b });
    if (url.endsWith('drumcompanion.json')) return body(JSON.stringify(MAPPING));
    if (url.endsWith('.sfz')) return body(SFZ);
    return { ok: false, status: 404 };
  }) as unknown as typeof fetch;
}

const OPENED = { mode: 'shared' as const, device: 'Speakers (A)', periodFrames: 480, periods: 2, sampleRate: 48000, bufferMs: 20 };

function makeBridge() {
  let listener: ((e: NativeEvent) => void) | null = null;
  const bridge = {
    status: jest.fn(async (): Promise<NativeStatus> => 'ready'),
    devices: jest.fn(async () => [
      { index: 0, name: 'Speakers (A)', isDefault: true },
      { index: 1, name: 'Headphones (B)', isDefault: false },
    ]),
    open: jest.fn(async (mode: 'shared' | 'exclusive', device: string | null) => ({ ...OPENED, mode, device: device ?? 'Speakers (A)' })),
    load: jest.fn(async (_id: number, _url: string) => 1000),
    unloadAll: jest.fn(async () => {}),
    shutdown: jest.fn(async () => {}),
    stats: jest.fn(async () => ({ open: true, running: true, bufferMs: 10, periodFrames: 240, periods: 2, sampleRate: 48000 })),
    play: jest.fn(),
    master: jest.fn(),
    playAlong: jest.fn(),
    metro: jest.fn(),
    metroStop: jest.fn(),
    onEvent: jest.fn((cb: (e: NativeEvent) => void) => {
      listener = cb;
      return () => {
        listener = null;
      };
    }),
  };
  const emit = (e: NativeEvent) => listener?.(e);
  return { bridge, emit };
}

async function setup() {
  const { bridge, emit } = makeBridge();
  const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
  await engine.start('shared', null);
  await engine.loadKit('a');
  return { engine, bridge, emit };
}

function idOf(bridge: ReturnType<typeof makeBridge>['bridge'], file: string): number {
  const call = (bridge.load.mock.calls as unknown as [number, string][]).find(([, url]) => url.endsWith(file));
  if (!call) throw new Error(`not loaded: ${file}`);
  return call[0];
}

describe('NativeAudioEngine', () => {
  it('opens the device and resends the master volume after open', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    engine.setMasterVolume(0.4);
    expect(engine.outputLatencyMs()).toBeNull();
    await engine.start('exclusive', 'Headphones (B)');
    expect(bridge.open).toHaveBeenCalledWith('exclusive', 'Headphones (B)');
    expect(bridge.master).toHaveBeenLastCalledWith(0.4);
    expect(engine.activeMode()).toBe('exclusive');
  });

  it('sends play along, and again after every open', async () => {
    const { engine, bridge } = await setup();
    expect(bridge.playAlong).toHaveBeenLastCalledWith(false);
    engine.setPlayAlong(true);
    expect(bridge.playAlong).toHaveBeenLastCalledWith(true);
    bridge.playAlong.mockClear();
    await engine.start('shared', null);
    expect(bridge.playAlong).toHaveBeenCalledWith(true);
  });

  it('reports output latency as the engine buffer plus 3 ms', async () => {
    const { engine } = await setup();
    expect(engine.outputLatencyMs()).toBe(23);
  });

  it('frees old samples, then loads each one through a kit:// URL with progress', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    const progress: [number, number][] = [];
    await engine.loadKit('a', (p) => progress.push([p.loaded, p.total]));
    expect(bridge.unloadAll).toHaveBeenCalledTimes(1);
    expect(bridge.unloadAll.mock.invocationCallOrder[0]).toBeLessThan(bridge.load.mock.invocationCallOrder[0]);
    const urls = (bridge.load.mock.calls as unknown as [number, string][]).filter(([id]) => id < 16376);
    expect(urls.slice(0, 4)).toEqual([
      [0, 'kit://a/sfz%20dir/snare/1.wav'],
      [1, 'kit://a/sfz%20dir/snare/3%20b.wav'],
      [2, 'kit://a/sfz%20dir/hat/open.wav'],
      [3, 'kit://a/sfz%20dir/hat/closed.wav'],
    ]);
    expect(progress).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]]);
    expect(engine.currentKitId()).toBe('a');
    expect(engine.currentCredits()).toBe('credits a');
  });

  it('play sends the sample id and the gain (velocity, SFZ volume, piece volume)', async () => {
    const { engine, bridge } = await setup();
    engine.setPieceVolume('snare', 0.5);
    engine.play({ piece: 'snare', zone: 'rim' }, 100);
    expect(bridge.play).toHaveBeenCalledTimes(1);
    const [id, gain, group] = bridge.play.mock.calls[0];
    expect(id).toBe(idOf(bridge, '3%20b.wav'));
    expect(gain).toBeCloseTo(velocityToGain(100) * Math.pow(10, -6 / 20) * 0.5, 6);
    expect(group).toBe(-1);
  });

  it('falls back to the head sound and ignores unmapped pieces', async () => {
    const { engine, bridge } = await setup();
    engine.play({ piece: 'snare', zone: 'edge' }, 90);
    expect(bridge.play.mock.calls[0][0]).toBe(idOf(bridge, 'snare/1.wav'));
    engine.play({ piece: 'kick', zone: 'head' }, 90);
    expect(bridge.play).toHaveBeenCalledTimes(1);
  });

  it('sends the hi-hat choke inside the play message (one IPC per hit)', async () => {
    const { engine, bridge } = await setup();
    engine.play({ piece: 'hihat-open', zone: 'head' }, 100);
    expect(bridge.play.mock.calls[0][2]).toBe(HIHAT_CHOKE_GROUP);
    expect(bridge.play.mock.calls[0][4]).toBe(-1);
    engine.play({ piece: 'hihat-closed', zone: 'head' }, 100);
    expect(bridge.play.mock.calls[1][2]).toBe(-1);
    expect(bridge.play.mock.calls[1][4]).toBe(HIHAT_CHOKE_GROUP);
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(bridge.play.mock.calls[2][4]).toBe(-1);
  });

  it('gives each sound its own stable voice key so the engine caps voices per sound', async () => {
    const { engine, bridge } = await setup();
    for (let i = 0; i < 10; i++) engine.play({ piece: 'snare', zone: 'head' }, 100);
    engine.play({ piece: 'snare', zone: 'rim' }, 100);
    const keys = bridge.play.mock.calls.map((c) => c[3]);
    expect(new Set(keys.slice(0, 10)).size).toBe(1);
    expect(keys[10]).not.toBe(keys[0]);
    for (const k of keys) expect(Number.isInteger(k)).toBe(true);
  });

  it('clamps volumes and sends the master to the engine', async () => {
    const { engine, bridge } = await setup();
    engine.setMasterVolume(2);
    expect(bridge.master).toHaveBeenLastCalledWith(1);
    engine.setPieceVolume('snare', -1);
    engine.play({ piece: 'snare', zone: 'head' }, 127);
    expect(bridge.play.mock.calls[0][1]).toBe(0);
  });

  it('does not play before a kit is loaded or while a new kit loads', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(bridge.play).not.toHaveBeenCalled();
    await engine.loadKit('a');
    let release!: () => void;
    bridge.load.mockImplementationOnce(() => new Promise<number>((r) => (release = () => r(1))));
    const second = engine.loadKit('a');
    await new Promise((r) => setTimeout(r, 0));
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(bridge.play).not.toHaveBeenCalled();
    release();
    await second;
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(bridge.play).toHaveBeenCalledTimes(1);
  });

  it('a newer kit load supersedes an older one', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    const first = engine.loadKit('a');
    const second = engine.loadKit('a');
    await expect(first).rejects.toThrow('Kit load superseded');
    await second;
    expect(engine.currentKitId()).toBe('a');
  });

  it('a failed sample load fails the kit load with the sample name', async () => {
    const { bridge } = makeBridge();
    bridge.load.mockImplementation(async (_id: number, url: string) => {
      if (url.includes('closed')) throw new Error('load: cannot decode: x');
      return 1;
    });
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    await expect(engine.loadKit('a')).rejects.toThrow('Failed to load sample hat/closed.wav: load: cannot decode: x');
    expect(engine.currentKitId()).toBeNull();
  });

  it('lists no devices while not in use, so a device refresh never spawns an engine', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await expect(engine.listOutputDevices()).resolves.toEqual([]);
    await engine.start('shared', null);
    await engine.release();
    await expect(engine.listOutputDevices()).resolves.toEqual([]);
    expect(bridge.devices).not.toHaveBeenCalled();
  });

  it('reports the engine status, and missing when asking fails', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    bridge.status.mockResolvedValueOnce('unsupported');
    await expect(engine.status()).resolves.toBe('unsupported');
    bridge.status.mockRejectedValueOnce(new Error('ipc'));
    await expect(engine.status()).resolves.toBe('missing');
  });

  it('lists the native devices by name and reopens the same mode on a device change', async () => {
    const { engine, bridge } = await setup();
    await expect(engine.listOutputDevices()).resolves.toEqual([
      { id: 'Speakers (A)', label: 'Speakers (A)' },
      { id: 'Headphones (B)', label: 'Headphones (B)' },
    ]);
    await engine.setOutputDevice('Headphones (B)');
    expect(bridge.open).toHaveBeenLastCalledWith('shared', 'Headphones (B)');
    await engine.setOutputDevice('default');
    expect(bridge.open).toHaveBeenLastCalledWith('shared', null);
  });

  it('Ultra low never falls back to the default device: a failed device change rejects for fallback', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('exclusive', null);
    bridge.open.mockRejectedValueOnce(new NativeEngineError('open-failed', 'busy'));
    const err = await engine.setOutputDevice('Headphones (B)').catch((e) => e);
    expect(err).toBeInstanceOf(NativeEngineError);
    expect(err).toMatchObject({ failure: 'open-failed', device: 'Headphones (B)', message: 'busy' });
    expect(bridge.open).toHaveBeenCalledTimes(2);
    expect(bridge.open).not.toHaveBeenLastCalledWith('exclusive', null);
  });

  it('a failed start names the device it tried', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    bridge.open.mockRejectedValueOnce(new NativeEngineError('open-failed', 'not connected'));
    await expect(engine.start('exclusive', 'Gone')).rejects.toMatchObject({ failure: 'open-failed', device: 'Gone' });
  });

  it('release during a start leaves the engine closed', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    let finish!: () => void;
    bridge.open.mockImplementationOnce(() => new Promise((r) => (finish = () => r({ ...OPENED }))));
    const starting = engine.start('shared', null);
    await engine.release();
    finish();
    await expect(starting).rejects.toThrow('superseded');
    expect(engine.activeMode()).toBeNull();
    expect(engine.outputLatencyMs()).toBeNull();
  });

  it('an engine timeout or crash while loading is a native failure; a decode error is a kit error', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    const failFirstKitSample = (error: Error) => {
      let failed = false;
      bridge.load.mockImplementation(async (_id: number, url: string) => {
        if (url.startsWith('click://') || failed) return 1000;
        failed = true;
        throw error;
      });
    };
    failFirstKitSample(new NativeEngineError('timeout', 'no answer'));
    await expect(engine.loadKit('a')).rejects.toMatchObject({ failure: 'timeout', message: 'Failed to load sample snare/1.wav: no answer' });
    failFirstKitSample(new NativeEngineError('open-failed', 'load: cannot decode'));
    const err = await engine.loadKit('a').catch((e) => e);
    expect(err).not.toBeInstanceOf(NativeEngineError);
    expect(err.message).toBe('Failed to load sample snare/1.wav: load: cannot decode');
  });

  it('when the new device fails, goes back to the default device and rejects', async () => {
    const { engine, bridge } = await setup();
    bridge.open.mockRejectedValueOnce(new NativeEngineError('open-failed', 'busy'));
    await expect(engine.setOutputDevice('Headphones (B)')).rejects.toThrow('busy');
    expect(bridge.open).toHaveBeenLastCalledWith('shared', null);
  });

  describe('device events', () => {
    afterEach(() => jest.useRealTimers());

    it('stopped then started within 1500 ms (default device changed) is not a failure', async () => {
      const { engine, bridge, emit } = await setup();
      jest.useFakeTimers();
      const failures: string[] = [];
      engine.onFailure((f) => failures.push(f));
      engine.setMasterVolume(0.6);
      bridge.master.mockClear();
      emit({ type: 'stopped' });
      emit({ type: 'rerouted' });
      jest.advanceTimersByTime(1000);
      emit({ type: 'started' });
      expect(bridge.master).toHaveBeenCalledWith(0.6);
      jest.advanceTimersByTime(5000);
      expect(failures).toEqual([]);
      jest.useRealTimers();
      await new Promise((r) => setTimeout(r, 0));
      expect(bridge.stats).toHaveBeenCalled();
      expect(engine.outputLatencyMs()).toBe(13);
      engine.play({ piece: 'snare', zone: 'head' }, 100);
      expect(bridge.play).toHaveBeenCalledTimes(1);
    });

    it('stopped with no started within 1500 ms is a lost device', async () => {
      const { engine, emit } = await setup();
      jest.useFakeTimers();
      const failures: string[] = [];
      engine.onFailure((f) => failures.push(f));
      emit({ type: 'stopped' });
      jest.advanceTimersByTime(1499);
      expect(failures).toEqual([]);
      jest.advanceTimersByTime(1);
      expect(failures).toEqual(['stopped']);
      expect(engine.outputLatencyMs()).toBeNull();
    });

    it('re-sends the master volume on every started', async () => {
      const { engine, bridge, emit } = await setup();
      engine.setMasterVolume(0.3);
      bridge.master.mockClear();
      emit({ type: 'started' });
      emit({ type: 'started' });
      expect(bridge.master.mock.calls).toEqual([[0.3], [0.3]]);
    });

    it('reports an unexpected exit as a crash right away', async () => {
      const { engine, emit } = await setup();
      jest.useFakeTimers();
      const failures: string[] = [];
      engine.onFailure((f) => failures.push(f));
      emit({ type: 'stopped' });
      emit({ type: 'exit', code: 1, expected: false });
      expect(failures).toEqual(['crashed']);
      jest.advanceTimersByTime(5000);
      expect(failures).toEqual(['crashed']);
      expect(engine.outputLatencyMs()).toBeNull();
    });

    it('a stop pending when the engine is released never fires', async () => {
      const { engine, emit } = await setup();
      jest.useFakeTimers();
      const failures: string[] = [];
      engine.onFailure((f) => failures.push(f));
      emit({ type: 'stopped' });
      const released = engine.release();
      jest.advanceTimersByTime(5000);
      await released;
      expect(failures).toEqual([]);
    });
  });

  it('tells the app when the device was rerouted or restarted (latency readout reset)', async () => {
    const { engine, emit } = await setup();
    const cb = jest.fn();
    engine.onDeviceChange(cb);
    emit({ type: 'rerouted' });
    emit({ type: 'started' });
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('ignores a stats reply without a positive buffer size', async () => {
    const { engine, bridge, emit } = await setup();
    bridge.stats.mockResolvedValueOnce({ open: false, running: false, bufferMs: 0, periodFrames: 0, periods: 0, sampleRate: 0 });
    emit({ type: 'rerouted' });
    await new Promise((r) => setTimeout(r, 0));
    expect(engine.outputLatencyMs()).toBe(23);
  });

  it('refreshes the output latency from stats after the device is rerouted', async () => {
    const { engine, bridge, emit } = await setup();
    emit({ type: 'rerouted' });
    await new Promise((r) => setTimeout(r, 0));
    expect(bridge.stats).toHaveBeenCalled();
    expect(engine.outputLatencyMs()).toBe(13);
  });

  it('release shuts the sidecar down, drops the kit and ignores the expected exit', async () => {
    const { engine, bridge, emit } = await setup();
    const failures: string[] = [];
    engine.onFailure((f) => failures.push(f));
    await engine.release();
    expect(bridge.shutdown).toHaveBeenCalled();
    emit({ type: 'exit', code: 0, expected: true });
    expect(failures).toEqual([]);
    expect(engine.currentKitId()).toBeNull();
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(bridge.play).not.toHaveBeenCalled();
  });
});

describe('NativeAudioEngine metronome', () => {
  const PLAN = { bpm: 120, beatsPerBar: 4, sound: 'woodblock' as const, volume: 0.8 };

  it('loads the built-in click sounds after each kit, at the reserved sample ids', async () => {
    const { bridge } = await setup();
    const loads = bridge.load.mock.calls as unknown as [number, string][];
    expect(loads.filter(([id]) => id >= 16376).sort((a, b) => a[0] - b[0])).toEqual([
      [16376, 'click://click-accent.wav'],
      [16377, 'click://click.wav'],
      [16378, 'click://woodblock-accent.wav'],
      [16379, 'click://woodblock.wav'],
      [16380, 'click://cowbell-accent.wav'],
      [16381, 'click://cowbell.wav'],
      [16382, 'click://beep-accent.wav'],
      [16383, 'click://beep.wav'],
    ]);
  });

  const clickLoads = (bridge: ReturnType<typeof makeBridge>['bridge']) =>
    (bridge.load.mock.calls as unknown as [number, string][]).filter(([, url]) => url.startsWith('click://'));

  it('a kit with a sample that fails to load still leaves the click sounds loaded', async () => {
    const { bridge } = makeBridge();
    bridge.load.mockImplementation(async (_id: number, url: string) => {
      if (url.startsWith('kit://')) throw new Error('load: cannot decode');
      return 1;
    });
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    await expect(engine.loadKit('a')).rejects.toThrow('cannot decode');
    expect(clickLoads(bridge)).toHaveLength(8);
    const lastUnload = Math.max(...bridge.unloadAll.mock.invocationCallOrder);
    const clickOrder = bridge.load.mock.invocationCallOrder.filter((_, i) => (bridge.load.mock.calls[i] as unknown as [number, string])[1].startsWith('click://'));
    expect(clickOrder.every((o) => o > lastUnload)).toBe(true);
  });

  it('with no kit loaded, starting the metronome loads the click sounds first, then starts the click', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    engine.startMetronome(PLAN);
    await new Promise((r) => setTimeout(r, 0));
    expect(clickLoads(bridge)).toHaveLength(8);
    expect(bridge.metro).toHaveBeenCalledTimes(1);
    expect(bridge.metro).toHaveBeenCalledWith(120, 4, 16378, 16379, 0.8, 0.8);
    expect(bridge.metro.mock.invocationCallOrder[0]).toBeGreaterThan(Math.max(...bridge.load.mock.invocationCallOrder));
  });

  it('a metronome stopped while its click sounds are still loading never starts', async () => {
    const { bridge } = makeBridge();
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    engine.startMetronome(PLAN);
    engine.stopMetronome();
    await new Promise((r) => setTimeout(r, 0));
    expect(bridge.metro).not.toHaveBeenCalled();
  });

  it('refuses a kit that would use the click sample ids', async () => {
    const { bridge } = makeBridge();
    const many = Array.from({ length: 16377 }, (_, i) => `<region> sample=s${i}.wav lokey=38 hikey=38`).join('\n');
    const fetchMany = jest.fn(async (url: string) => {
      const body = (b: string) => ({ ok: true, status: 200, json: async () => JSON.parse(b), text: async () => b });
      return url.endsWith('drumcompanion.json') ? body(JSON.stringify(MAPPING)) : body(many);
    }) as unknown as typeof fetch;
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, fetchMany);
    await engine.start('shared', null);
    await expect(engine.loadKit('a')).rejects.toThrow('16377');
    expect(bridge.load).not.toHaveBeenCalled();
  });

  it('a click sound that fails to load does not fail the kit', async () => {
    const { bridge } = makeBridge();
    bridge.load.mockImplementation(async (_id: number, url: string) => {
      if (url.startsWith('click://')) throw new Error('missing');
      return 1;
    });
    const engine = new NativeAudioEngine(bridge as unknown as NativeBridge, makeFetch());
    await engine.start('shared', null);
    await expect(engine.loadKit('a')).resolves.toBeUndefined();
    expect(engine.currentKitId()).toBe('a');
  });

  it('starts the engine metronome with the accent and beat sounds at the click volume', async () => {
    const { engine, bridge } = await setup();
    engine.startMetronome(PLAN);
    expect(bridge.metro).toHaveBeenLastCalledWith(120, 4, 16378, 16379, 0.8, 0.8);
    engine.startMetronome({ ...PLAN, sound: 'beep', bpm: 97, beatsPerBar: 7 });
    expect(bridge.metro).toHaveBeenLastCalledWith(97, 7, 16382, 16383, 0.8, 0.8);
    engine.stopMetronome();
    expect(bridge.metroStop).toHaveBeenCalledTimes(1);
  });

  it('kit hi-hat uses the kit closed hi-hat sample, beat 1 louder', async () => {
    const { engine, bridge } = await setup();
    expect(engine.hasKitHihat()).toBe(true);
    engine.startMetronome({ ...PLAN, sound: 'kit-hihat' });
    const hat = idOf(bridge, 'hat/closed.wav');
    expect(bridge.metro).toHaveBeenLastCalledWith(120, 4, hat, hat, 0.8 * ACCENT_GAIN, 0.8 * BEAT_GAIN);
  });

  it('maps the engine beat position to the bar beat and the time since it', async () => {
    const { engine, bridge } = await setup();
    engine.startMetronome(PLAN);
    bridge.stats.mockResolvedValueOnce({ ...OPENED, metroOn: true, metroBarBeat: 3, metroFramesSinceBeat: 2400 } as never);
    await expect(engine.metronomePosition()).resolves.toEqual({ barBeat: 3, msSinceBeat: 27 });
    bridge.stats.mockResolvedValueOnce({ ...OPENED, metroOn: false } as never);
    await expect(engine.metronomePosition()).resolves.toBeNull();
  });
  it('the position subtracts the output delay, stepping back a beat when needed', async () => {
    const { engine, bridge } = await setup();
    engine.startMetronome(PLAN);
    bridge.stats.mockResolvedValueOnce({ ...OPENED, metroOn: true, metroBarBeat: 1, metroFramesSinceBeat: 960 } as never);
    await expect(engine.metronomePosition()).resolves.toEqual({ barBeat: 0, msSinceBeat: 497 });
    bridge.stats.mockResolvedValueOnce({ ...OPENED, metroOn: true, metroBarBeat: 0, metroFramesSinceBeat: 0 } as never);
    await expect(engine.metronomePosition()).resolves.toEqual({ barBeat: 3, msSinceBeat: 477 });
  });
});

describe('createIpcBridge', () => {
  it('forwards metronome start and stop', () => {
    const api = { metro: jest.fn(), metroStop: jest.fn() };
    const bridge = createIpcBridge(api as unknown as NativeIpcApi);
    bridge.metro(97, 3, 16378, 16379, 0.8, 0.48);
    bridge.metroStop();
    expect(api.metro).toHaveBeenCalledWith(97, 3, 16378, 16379, 0.8, 0.48);
    expect(api.metroStop).toHaveBeenCalledTimes(1);
  });

  it('unwraps ok results and turns failures into NativeEngineError with a failure kind', async () => {
    const api = {
      status: jest.fn(async (): Promise<NativeStatus> => 'ready'),
      devices: jest.fn(async () => ({ ok: true, value: [] })),
      open: jest.fn(async () => ({ ok: false, code: 'failed', error: 'open exclusive failed: busy' })),
      load: jest.fn(async () => ({ ok: false, code: 'missing', error: 'not built' })),
      unloadAll: jest.fn(async () => ({ ok: false, code: 'timeout', error: 't' })),
      shutdown: jest.fn(async () => ({ ok: true, value: undefined })),
      stats: jest.fn(async () => ({ ok: true, value: { bufferMs: 5 } })),
      play: jest.fn(),
      master: jest.fn(),
      onEvent: jest.fn(() => () => {}),
    };
    const bridge = createIpcBridge(api as unknown as NativeIpcApi);
    await expect(bridge.devices()).resolves.toEqual([]);
    await expect(bridge.open('exclusive', null)).rejects.toMatchObject({ failure: 'open-failed', message: 'open exclusive failed: busy' });
    await expect(bridge.load(0, 'kit://a/x.wav')).rejects.toMatchObject({ failure: 'missing' });
    await expect(bridge.unloadAll()).rejects.toMatchObject({ failure: 'timeout' });
    bridge.play(1, 0, -1, 2, 3);
    expect(api.play).toHaveBeenCalledWith(1, 0, -1, 2, 3);
  });
});
