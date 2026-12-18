import { WebAudioEngine, velocityToGain, MAX_VOICES_PER_SOUND, VOICE_FADE_S } from '../audio-engine';

class FakeParam {
  value = 1;
  cancelScheduledValues = jest.fn();
  setValueAtTime = jest.fn();
  linearRampToValueAtTime = jest.fn();
}
class FakeGain {
  gain = new FakeParam();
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
  // kit 'b' fails on snare/3.wav, kit 'a' loads fine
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
    // master lives on its own node, piece volume on the voice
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
    expect(openGain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, VOICE_FADE_S);
    expect(openSrc.stop).toHaveBeenCalledWith(VOICE_FADE_S);
    // closed voice itself is not faded
    expect(ctx.sources[1].stop).not.toHaveBeenCalled();
  });

  it('caps voices per sound at 8 and fades the oldest', async () => {
    const { ctx, engine } = await setup();
    for (let i = 0; i < 20; i++) engine.play({ piece: 'snare', zone: 'head' }, 100);
    const unfaded = ctx.sources.filter((s) => s.stop.mock.calls.length === 0);
    expect(MAX_VOICES_PER_SOUND).toBe(8);
    expect(unfaded).toHaveLength(8);
    // the oldest were the ones faded
    expect(ctx.sources[0].stop).toHaveBeenCalled();
    expect(ctx.sources[19].stop).not.toHaveBeenCalled();
    // ended voices are removed from tracking: ending 12 faded ones then playing again fades none extra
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
    expect(ctxs).toHaveLength(0); // no new AudioContext was opened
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
