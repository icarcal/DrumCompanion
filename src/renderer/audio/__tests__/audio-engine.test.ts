import { WebAudioEngine, velocityToGain, MAX_VOICES_PER_SOUND } from '../audio-engine';
import { CHOKE_FADE_MS } from '../../../shared/choke';
import { ACCENT_GAIN, BEAT_GAIN } from '../../metronome/click-samples';

class FakeParam {
  value = 1;
  cancelScheduledValues = jest.fn();
  setValueAtTime = jest.fn();
  linearRampToValueAtTime = jest.fn();
}
class FakeGain {
  gain = new FakeParam();
  connect = jest.fn();
  disconnect = jest.fn();
}
class FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  curve: Float32Array | null = null;
  connect = jest.fn();
}
class FakeSource {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  connect = jest.fn();
  start = jest.fn();
  stop = jest.fn();
}
class FakeCtx {
  currentTime = 0;
  state = 'running';
  destination = {};
  resume = jest.fn(() => Promise.resolve());
  sources: FakeSource[] = [];
  gains: FakeGain[] = [];
  createBufferSource() { const s = new FakeSource(); this.sources.push(s); return s; }
  compressors: FakeNode[] = [];
  shapers: FakeNode[] = [];
  createDynamicsCompressor() { const n = new FakeNode(); this.compressors.push(n); return n; }
  createWaveShaper() { const n = new FakeNode(); this.shapers.push(n); return n; }
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  decodeAudioData(data: ArrayBuffer) {
    return Promise.resolve({ tag: new Uint8Array(data)[0] });
  }
}

const SFZ = `
<region> sample=snare/1.wav lokey=38 hikey=38 lovel=1 hivel=127
<region> sample=snare/3.wav lokey=40 hikey=40 lovel=1 hivel=127
<region> sample=hat/open.wav lokey=46 hikey=46 group=2 off_by=1
<region> sample=hat/closed.wav lokey=42 hikey=42 group=1
`;

function mapping(id: string, sfz = 'kit.sfz') {
  return {
    id, name: id, sfz, credits: `credits ${id}`,
    sounds: {
      'snare:head': [38], 'snare:rim': [40],
      'hihat-open:head': [46], 'hihat-closed:head': [42],
    },
  };
}

function makeFetch(opts: { failPath?: string; sfz?: string; byte?: number; mapping?: object } = {}) {
  const calls: string[] = [];
  const fn = jest.fn(async (url: string) => {
    calls.push(url);
    if (opts.failPath && url.includes(opts.failPath)) throw new Error('net down');
    const body = (b: BodyInit) => ({ ok: true, status: 200, json: async () => JSON.parse(b as string), text: async () => b as string, arrayBuffer: async () => new Uint8Array([opts.byte ?? 1]).buffer });
    if (url.endsWith('drumcompanion.json')) {
      const id = url.split('/')[2];
      return body(JSON.stringify(opts.mapping ?? mapping(id)));
    }
    if (url.endsWith('.sfz')) return body(opts.sfz ?? SFZ);
    return body('');
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

async function setup(fetchOpts = {}) {
  const ctx = new FakeCtx();
  const f = makeFetch(fetchOpts);
  const fn = ((url: string) =>
    url.startsWith('kit://b/') && url.endsWith('snare/3.wav')
      ? Promise.reject(new Error('net down'))
      : f.fn(url)) as unknown as typeof fetch;
  const engine = new WebAudioEngine(ctx as unknown as AudioContext, fn);
  await engine.loadKit('a');
  return { ctx, engine, f };
}

describe('velocityToGain', () => {
  it('is 0 at 0, 1 at 127, monotonic', () => {
    expect(velocityToGain(0)).toBe(0);
    expect(velocityToGain(127)).toBeCloseTo(1);
    expect(velocityToGain(200)).toBe(1);
    let prev = -1;
    for (let v = 0; v <= 127; v++) {
      const g = velocityToGain(v);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });
});

describe('WebAudioEngine', () => {
  it('loadKit reports progress to total and exposes kit info', async () => {
    const ctx = new FakeCtx();
    const f = makeFetch();
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, f.fn);
    const seen: number[] = [];
    await engine.loadKit('a', (p: { loaded: number; total: number }) => { expect(p.total).toBe(4); seen.push(p.loaded); });
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(engine.currentKitId()).toBe('a');
    expect(engine.currentCredits()).toBe('credits a');
    expect(f.calls).toContain('kit://a/drumcompanion.json');
    expect(f.calls).toContain('kit://a/kit.sfz');
    expect(f.calls).toContain('kit://a/snare/1.wav');
  });

  it('resolves samples relative to the sfz folder, encoding segments', async () => {
    const ctx = new FakeCtx();
    const f = makeFetch({ mapping: mapping('a', 'my kit/kit.sfz'), sfz: '<region> sample=a b/x y.wav lokey=38 hikey=38' });
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, f.fn);
    await engine.loadKit('a');
    expect(f.calls).toContain('kit://a/my%20kit/kit.sfz');
    expect(f.calls).toContain('kit://a/my%20kit/a%20b/x%20y.wav');
  });

  it('play starts a source with the picked buffer', async () => {
    const { ctx, engine } = await setup();
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0].buffer).toEqual({ tag: 1 });
    expect(ctx.sources[0].start).toHaveBeenCalledWith(0);
  });

  it('play applies master and piece volume', async () => {
    const { ctx, engine } = await setup();
    engine.play({ piece: 'snare', zone: 'head' }, 127);
    const base = ctx.gains[ctx.gains.length - 1].gain.value;
    engine.setPieceVolume('snare', 0.5);
    engine.setMasterVolume(0.5);
    engine.play({ piece: 'snare', zone: 'head' }, 127);
    const voiceGain = ctx.gains[ctx.gains.length - 1].gain.value;
    expect(base).toBeCloseTo(1);
    expect(voiceGain).toBeCloseTo(0.5);
    const master = ctx.gains[0];
    expect(master.gain.value).toBeCloseTo(0.5);
  });

  it('open hi-hat is choked by closed hi-hat', async () => {
    const { ctx, engine } = await setup();
    engine.play({ piece: 'hihat-open', zone: 'head' }, 100);
    const openGain = ctx.gains[ctx.gains.length - 1];
    const openSrc = ctx.sources[0];
    engine.play({ piece: 'hihat-closed', zone: 'head' }, 100);
    expect(openGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, CHOKE_FADE_MS / 1000);
    expect(openSrc.stop).toHaveBeenCalledWith(CHOKE_FADE_MS / 1000);
    expect(ctx.sources[1].stop).not.toHaveBeenCalled();
  });

  it('play along sends hits through the compressor and never lets the output pass half scale', async () => {
    const { ctx, engine } = await setup();
    const master = ctx.gains[0];
    engine.setPlayAlong(true);
    engine.setPlayAlong(true);
    expect(ctx.compressors).toHaveLength(1);
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctx.gains[ctx.gains.length - 1].connect).toHaveBeenCalledWith(ctx.compressors[0]);
    const output = ctx.gains.find((g) => g.connect.mock.calls.some(([to]) => to === ctx.shapers[0]));
    expect(output).toBeDefined();
    expect(master.connect).toHaveBeenLastCalledWith(output);
    expect(ctx.shapers[0].connect).toHaveBeenCalledWith(ctx.destination);
    const curve = Array.from(ctx.shapers[0].curve!);
    expect(Math.max(...curve.map(Math.abs))).toBeLessThanOrEqual(0.5);
    expect(curve[(curve.length - 1) / 2]).toBeCloseTo(0);

    engine.setPlayAlong(false);
    expect(master.connect).toHaveBeenLastCalledWith(ctx.destination);
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctx.gains[ctx.gains.length - 1].connect).toHaveBeenCalledWith(master);
  });

  it('play along chosen before the first sound applies when the audio starts', async () => {
    const ctx = new FakeCtx();
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, makeFetch().fn);
    engine.setPlayAlong(true);
    await engine.loadKit('a');
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctx.compressors).toHaveLength(1);
    expect(ctx.gains[ctx.gains.length - 1].connect).toHaveBeenCalledWith(ctx.compressors[0]);
  });

  it('caps voices per sound at 8 and fades the oldest', async () => {
    const { ctx, engine } = await setup();
    for (let i = 0; i < 20; i++) engine.play({ piece: 'snare', zone: 'head' }, 100);
    const unfaded = ctx.sources.filter((s) => s.stop.mock.calls.length === 0);
    expect(MAX_VOICES_PER_SOUND).toBe(8);
    expect(unfaded).toHaveLength(8);
    expect(ctx.sources[0].stop).toHaveBeenCalled();
    expect(ctx.sources[19].stop).not.toHaveBeenCalled();
    ctx.sources.slice(0, 12).forEach((s) => s.onended?.());
    ctx.sources.slice(12).forEach((s) => s.onended?.());
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    const last = ctx.sources[ctx.sources.length - 1];
    expect(last.stop).not.toHaveBeenCalled();
    expect(ctx.sources.slice(0, 20).every((s) => s.stop.mock.calls.length <= 1)).toBe(true);
  });

  it('resumes a suspended context and still starts the hit', async () => {
    const { ctx, engine } = await setup();
    ctx.state = 'suspended';
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctx.resume).toHaveBeenCalled();
    expect(ctx.sources[0].start).toHaveBeenCalledWith(0);
  });

  it('failed sample keeps previous kit', async () => {
    const { ctx, engine, f } = await setup();
    await expect(engine.loadKit('b')).rejects.toThrow('snare/3.wav');
    expect(engine.currentKitId()).toBe('a');
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctx.sources[0].buffer).toEqual({ tag: 1 });
    expect(f.calls.length).toBeGreaterThan(0);
  });

  it('rejects with the sample path on non-ok response', async () => {
    const ctx = new FakeCtx();
    const fn = (async (url: string) => {
      if (url.endsWith('drumcompanion.json')) return { ok: true, json: async () => mapping('a') };
      if (url.endsWith('.sfz')) return { ok: true, text: async () => SFZ };
      return { ok: !url.includes('hat/open.wav'), status: 404, arrayBuffer: async () => new ArrayBuffer(1) };
    }) as unknown as typeof fetch;
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, fn);
    await expect(engine.loadKit('a')).rejects.toThrow('hat/open.wav');
  });

  it('a slower earlier load does not overwrite a later one', async () => {
    const ctx = new FakeCtx();
    const f = makeFetch();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const fn = (async (url: string) => {
      if (url.startsWith('kit://a/')) await gate;
      return f.fn(url);
    }) as unknown as typeof fetch;
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, fn);
    const slowA = engine.loadKit('a');
    const resultA = slowA.then(() => 'ok', (e: Error) => e.message);
    await engine.loadKit('b');
    release();
    expect(await resultA).toContain('superseded');
    expect(engine.currentKitId()).toBe('b');
  });

  it('stops fetching after a sample fails', async () => {
    const ctx = new FakeCtx();
    const f = makeFetch();
    const fn = ((url: string) =>
      url.endsWith('snare/1.wav') ? Promise.reject(new Error('x')) : f.fn(url)) as unknown as typeof fetch;
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, fn);
    const seen: number[] = [];
    await expect(engine.loadKit('a', (p) => seen.push(p.loaded))).rejects.toThrow('snare/1.wav');
    expect(seen.length).toBeLessThan(4);
  });

  it('play before any kit is a no-op', () => {
    const ctx = new FakeCtx();
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, makeFetch().fn);
    expect(() => engine.play({ piece: 'snare', zone: 'head' }, 100)).not.toThrow();
    expect(ctx.sources).toHaveLength(0);
    expect(engine.currentKitId()).toBeNull();
    expect(engine.currentCredits()).toBeNull();
  });
});

describe('output device', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const origAC = g.AudioContext;
  const origNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  afterEach(() => {
    g.AudioContext = origAC;
    if (origNav) Object.defineProperty(globalThis, 'navigator', origNav);
  });

  class SinkCtx extends FakeCtx {
    static last: SinkCtx | null = null;
    static opts: unknown;
    sinkCalls: string[] = [];
    failIds = new Set<string>();
    constructor(opts?: unknown) { super(); SinkCtx.last = this; SinkCtx.opts = opts; }
    setSinkId = jest.fn(async (id: string) => {
      this.sinkCalls.push(id);
      if (this.failIds.has(id)) throw new Error('gone');
    });
  }

  it('creates the context asking for the smallest buffer (latencyHint 0)', async () => {
    g.AudioContext = SinkCtx;
    const engine = new WebAudioEngine(undefined, makeFetch().fn);
    await engine.loadKit('a');
    expect(SinkCtx.opts).toEqual({ latencyHint: 0 });
  });

  it('applies a remembered device when the context is created', async () => {
    g.AudioContext = SinkCtx;
    const engine = new WebAudioEngine(undefined, makeFetch().fn);
    await engine.setOutputDevice('dev1');
    await engine.loadKit('a');
    expect(SinkCtx.last!.sinkCalls).toEqual(['dev1']);
  });

  it('does not call setSinkId at creation for the default device', async () => {
    g.AudioContext = SinkCtx;
    const engine = new WebAudioEngine(undefined, makeFetch().fn);
    await engine.setOutputDevice(null);
    await engine.loadKit('a');
    expect(SinkCtx.last!.sinkCalls).toEqual([]);
  });

  it('switches a live context; null and "default" map to the system default', async () => {
    const ctx = new SinkCtx();
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, makeFetch().fn);
    await engine.setOutputDevice('dev2');
    await engine.setOutputDevice(null);
    await engine.setOutputDevice('default');
    expect(ctx.sinkCalls).toEqual(['dev2', '', '']);
  });

  it('falls back to default and rejects when the device is gone', async () => {
    const ctx = new SinkCtx();
    ctx.failIds.add('dead');
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, makeFetch().fn);
    await expect(engine.setOutputDevice('dead')).rejects.toThrow();
    expect(ctx.sinkCalls).toEqual(['dead', '']);
  });

  it('listOutputDevices keeps audiooutput, drops Default/Communications, names blanks', async () => {
    const devices = [
      { kind: 'audioinput', deviceId: 'mic', label: 'Mic' },
      { kind: 'audiooutput', deviceId: 'default', label: 'Default - Speakers' },
      { kind: 'audiooutput', deviceId: 'communications', label: 'Communications - Speakers' },
      { kind: 'audiooutput', deviceId: 'a', label: 'Speakers' },
      { kind: 'audiooutput', deviceId: 'b', label: '' },
    ];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { mediaDevices: { enumerateDevices: jest.fn(async () => devices) } },
    });
    const engine = new WebAudioEngine(new FakeCtx() as unknown as AudioContext, makeFetch().fn);
    expect(await engine.listOutputDevices()).toEqual([
      { id: 'a', label: 'Speakers' },
      { id: 'b', label: 'Output device 2' },
    ]);
  });
});

describe('WebAudioEngine.release / acquire', () => {
  async function loaded() {
    const ctxs: FakeCtx[] = [];
    const first = new FakeCtx();
    const close = jest.fn(() => Promise.resolve());
    (first as unknown as { close: typeof close }).close = close;
    const f = makeFetch();
    const engine = new WebAudioEngine(first as unknown as AudioContext, f.fn, () => {
      const c = new FakeCtx();
      ctxs.push(c);
      return c as unknown as AudioContext;
    });
    await engine.loadKit('a');
    return { engine, first, close, ctxs };
  }

  it('closes the AudioContext and drops the kit', async () => {
    const { engine, first, close } = await loaded();
    await engine.release();
    expect(close).toHaveBeenCalled();
    expect(engine.currentKitId()).toBeNull();
    expect(engine.outputLatencyMs()).toBeNull();
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(first.sources).toHaveLength(0);
  });

  it('refuses to load or play after release until acquired again', async () => {
    const { engine, ctxs } = await loaded();
    await engine.release();
    await expect(engine.loadKit('a')).rejects.toThrow('Audio engine released');
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctxs).toHaveLength(0);
    engine.acquire();
    await engine.loadKit('a');
    expect(ctxs).toHaveLength(1);
    engine.play({ piece: 'snare', zone: 'head' }, 100);
    expect(ctxs[0].sources).toHaveLength(1);
  });

  it('a load in flight when released is superseded', async () => {
    const ctx = new FakeCtx();
    (ctx as unknown as { close: () => Promise<void> }).close = () => Promise.resolve();
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, makeFetch().fn);
    const loading = engine.loadKit('a');
    await engine.release();
    await expect(loading).rejects.toThrow(/superseded|released/);
    expect(engine.currentKitId()).toBeNull();
  });
});

describe('WebAudioEngine metronome', () => {
  const BYTES: Record<string, number> = {
    'click://woodblock-accent.wav': 9,
    'click://woodblock.wav': 8,
    'click://click-accent.wav': 7,
    'click://click.wav': 6,
  };

  async function metroSetup(kitMapping?: object, kit: 'load' | 'none' | 'fail' = 'load') {
    const ctx = new FakeCtx();
    const starts: { when: number; at: number; tag: number }[] = [];
    const origCreate = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => {
      const s = origCreate();
      s.start.mockImplementation((when?: number) => {
        starts.push({ when: when ?? 0, at: ctx.currentTime, tag: (s.buffer as { tag: number }).tag });
      });
      return s;
    };
    const base = makeFetch(kitMapping ? { mapping: kitMapping } : {});
    const fn = (async (url: string) => {
      if (url.startsWith('click://')) {
        return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([BYTES[url] ?? 5]).buffer };
      }
      if (kit === 'fail' && url.startsWith('kit://') && url.endsWith('.wav')) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      const res = await base.fn(url);
      return url.endsWith('hat/closed.wav') ? { ...res, arrayBuffer: async () => new Uint8Array([3]).buffer } : res;
    }) as unknown as typeof fetch;
    const engine = new WebAudioEngine(ctx as unknown as AudioContext, fn);
    if (kit === 'load') await engine.loadKit('a');
    if (kit === 'fail') await expect(engine.loadKit('a')).rejects.toThrow();
    jest.useFakeTimers();
    const advance = (seconds: number): void => {
      for (let i = 0; i < Math.round(seconds / 0.025); i++) {
        ctx.currentTime += 0.025;
        jest.advanceTimersByTime(25);
      }
    };
    const clicks = () => starts.filter((s) => s.tag !== 1);
    return { ctx, engine, advance, clicks };
  }

  afterEach(() => jest.useRealTimers());

  const PLAN = { bpm: 120, beatsPerBar: 4, sound: 'woodblock' as const, volume: 0.8 };

  it('schedules every click on the audio clock grid, the first of the bar with the accent sound', async () => {
    const { engine, advance, clicks } = await metroSetup();
    engine.startMetronome(PLAN);
    advance(2);
    const c = clicks();
    const t0 = c[0].when;
    expect(c.slice(0, 5).map((s) => s.when)).toEqual([t0, t0 + 0.5, t0 + 1, t0 + 1.5, t0 + 2]);
    expect(c.slice(0, 5).map((s) => s.tag)).toEqual([9, 8, 8, 8, 9]);
    expect(c.every((s) => s.when >= s.at)).toBe(true);
  });

  it('clicks with no kit loaded: the click sounds load when the metronome starts', async () => {
    const { engine, advance, clicks } = await metroSetup(undefined, 'none');
    engine.startMetronome(PLAN);
    await jest.runOnlyPendingTimersAsync();
    advance(1);
    expect(clicks().length).toBeGreaterThanOrEqual(2);
    expect(clicks()[0].tag).toBe(9);
  });

  it('a metronome stopped while its click sounds are still loading never starts', async () => {
    const { engine, advance, clicks } = await metroSetup(undefined, 'none');
    engine.startMetronome(PLAN);
    engine.stopMetronome();
    await jest.runOnlyPendingTimersAsync();
    advance(1);
    expect(clicks()).toHaveLength(0);
  });

  it('clicks after a kit fails to load', async () => {
    const { engine, advance, clicks } = await metroSetup(undefined, 'fail');
    engine.startMetronome(PLAN);
    await jest.runOnlyPendingTimersAsync();
    advance(1);
    expect(clicks().length).toBeGreaterThanOrEqual(2);
  });

  it('sends clicks around the master volume, at the click volume', async () => {
    const { ctx, engine, advance } = await metroSetup();
    engine.setMasterVolume(0);
    engine.startMetronome(PLAN);
    advance(0.1);
    const clickGain = ctx.gains.find((g) => g.gain.value === 0.8)!;
    expect(clickGain).toBeDefined();
    expect(clickGain.connect).toHaveBeenCalledWith(ctx.destination);
  });

  it('skips clicks whose time passed while the timer was held up, and stays on the grid', async () => {
    const { ctx, engine, advance, clicks } = await metroSetup();
    engine.startMetronome(PLAN);
    advance(0.1);
    const t0 = clicks()[0].when;
    ctx.currentTime += 2;
    advance(1);
    const late = clicks().slice(1);
    expect(late.length).toBeGreaterThan(0);
    for (const s of late) {
      expect(s.when).toBeGreaterThanOrEqual(s.at);
      expect(((s.when - t0) / 0.5) % 1).toBeCloseTo(0, 9);
    }
    expect(late[0].when).toBeGreaterThan(t0 + 2);
  });

  it('a tempo change keeps the beat that is due and applies from the next one', async () => {
    const { engine, advance, clicks } = await metroSetup();
    engine.startMetronome(PLAN);
    advance(0.6);
    engine.startMetronome({ ...PLAN, bpm: 60 });
    advance(2);
    const t0 = clicks()[0].when;
    const when = clicks().map((s) => s.when);
    expect(when).toHaveLength(4);
    [t0, t0 + 0.5, t0 + 1, t0 + 2].forEach((t, i) => expect(when[i]).toBeCloseTo(t, 9));
  });

  it('stop cancels clicks already scheduled and schedules no more', async () => {
    const { ctx, engine, advance, clicks } = await metroSetup();
    engine.startMetronome(PLAN);
    advance(0.45);
    const scheduled = ctx.sources.filter((s) => s.start.mock.calls.length > 0);
    engine.stopMetronome();
    expect(scheduled.every((s) => s.stop.mock.calls.length > 0)).toBe(true);
    const n = clicks().length;
    advance(2);
    expect(clicks()).toHaveLength(n);
    await expect(engine.metronomePosition()).resolves.toBeNull();
  });

  it('kit hi-hat plays the kit closed hi-hat, beat 1 louder', async () => {
    const { ctx, engine, advance, clicks } = await metroSetup();
    expect(engine.hasKitHihat()).toBe(true);
    engine.startMetronome({ ...PLAN, sound: 'kit-hihat' });
    advance(0.6);
    expect(clicks().slice(0, 2).map((s) => s.tag)).toEqual([3, 3]);
    const values = ctx.gains.map((g) => g.gain.value);
    expect(values).toContain(0.8 * ACCENT_GAIN);
    expect(values).toContain(0.8 * BEAT_GAIN);
  });

  it('kit hi-hat on a kit without a closed hi-hat plays Click', async () => {
    const noHat = { id: 'a', name: 'a', sfz: 'kit.sfz', credits: '', sounds: { 'snare:head': [38] } };
    const { engine, advance, clicks } = await metroSetup(noHat);
    expect(engine.hasKitHihat()).toBe(false);
    engine.startMetronome({ ...PLAN, sound: 'kit-hihat' });
    advance(0.6);
    expect(clicks().slice(0, 2).map((s) => s.tag)).toEqual([7, 6]);
  });

  it('reports the beat of the bar that was last heard', async () => {
    const { engine, advance } = await metroSetup();
    engine.startMetronome(PLAN);
    advance(1.2);
    const pos = await engine.metronomePosition();
    expect(pos?.barBeat).toBe(2);
    expect(pos!.msSinceBeat).toBeGreaterThanOrEqual(0);
    expect(pos!.msSinceBeat).toBeLessThan(500);
  });

  it('release stops the metronome', async () => {
    const { engine, advance, clicks } = await metroSetup();
    engine.startMetronome(PLAN);
    advance(0.1);
    await engine.release();
    const n = clicks().length;
    advance(2);
    expect(clicks()).toHaveLength(n);
  });
});
