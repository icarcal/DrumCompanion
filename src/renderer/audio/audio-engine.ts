import { CancelledError, messageOf } from '../../shared/errors';
import { clamp } from '../../shared/parse';
import { DrumPieceId } from '../drums/drum-types';
import { PadHit } from '../pads/pad-types';
import { KitDefinition, RoundRobin, SoundKey, createRoundRobin } from './kit-model';
import { CHOKE_FADE_MS } from '../../shared/choke';
import { MAX_VOICES_PER_SOUND, VOICE_FADE_S, fetchKitDefinition, planHit } from './sampler';
import { t } from '../i18n/i18n';
import { BeatClock } from '../metronome/beat-clock';
import { ACCENT_GAIN, ALL_CLICK_URLS, BEAT_GAIN, BeatPosition, ClickPlan, clickUrls, kitHihatPath } from '../metronome/click-samples';

export { MAX_VOICES_PER_SOUND, VOICE_FADE_S, velocityToGain } from './sampler';

export interface LoadProgress {
  loaded: number;
  total: number;
}

export interface AudioEngine {
  loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void>;
  play(hit: PadHit, velocity: number): void;
  setMasterVolume(v: number): void;
  setPieceVolume(piece: DrumPieceId, v: number): void;
  setPlayAlong(on: boolean): void;
  currentKitId(): string | null;
  currentCredits(): string | null;
  outputLatencyMs(): number | null;
  setOutputDevice(deviceId: string | null): Promise<void>;
  listOutputDevices(): Promise<OutputDevice[]>;
  release(): Promise<void>;
  startMetronome(plan: ClickPlan): void;
  stopMetronome(): void;
  metronomePosition(): Promise<BeatPosition | null>;
  hasKitHihat(): boolean;
}

export interface OutputDevice {
  id: string;
  label: string;
}

const DECODE_CONCURRENCY = 6;
const METRO_TICK_MS = 25;
const METRO_LOOKAHEAD_S = 0.1;
const METRO_LEAD_S = 0.03;

interface ClickPick {
  accent: AudioBuffer;
  beat: AudioBuffer;
  accentGain: number;
  beatGain: number;
}

interface MetroRun {
  plan: ClickPlan;
  clock: BeatClock;
  next: number;
  barStart: number;
  timer: ReturnType<typeof setInterval>;
  pending: Set<AudioBufferSourceNode>;
  heard: { time: number; barBeat: number }[];
}

interface PlayAlongNodes {
  input: DynamicsCompressorNode;
  output: GainNode;
}

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  chokedBy: number | null;
  fading: boolean;
}

type SinkContext = AudioContext & { setSinkId(id: string): Promise<void> };

// Same idea as the native engine: lift the body of each hit, and keep the output under half scale for other apps.
const ALONG_CEILING = 0.5;
const ALONG_CURVE = Float32Array.from({ length: 1025 }, (_, i) => {
  const x = (i - 512) / 256;
  const knee = 0.8;
  const a = Math.abs(x);
  const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
  return Math.sign(x) * y * ALONG_CEILING;
});

function createPlayAlong(ctx: AudioContext, master: GainNode): PlayAlongNodes {
  const input = ctx.createDynamicsCompressor();
  input.threshold.value = -6;
  input.knee.value = 0;
  input.ratio.value = 4;
  input.attack.value = 0;
  input.release.value = 0.05;
  // The browser's compressor already lifts its output by 2.7 dB; this makes it the native engine's 2.5 times.
  const lift = ctx.createGain();
  lift.gain.value = 1.84;
  // The curve only takes -1 to 1, so it covers -2 to 2 and its input is halved.
  const output = ctx.createGain();
  output.gain.value = 0.5;
  const ceiling = ctx.createWaveShaper();
  ceiling.curve = ALONG_CURVE;
  input.connect(lift);
  lift.connect(master);
  output.connect(ceiling);
  ceiling.connect(ctx.destination);
  return { input, output };
}

export class WebAudioEngine implements AudioEngine {
  private ctx: AudioContext | null;
  private master: GainNode | null = null;
  private masterVolume = 1;
  private playAlong = false;
  private along: PlayAlongNodes | null = null;
  private pieceVolume = new Map<DrumPieceId, number>();
  private kit: KitDefinition | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private rr: RoundRobin = createRoundRobin();
  private voices = new Map<SoundKey, Voice[]>();
  private loadSeq = 0;
  private outputDeviceId: string | null = null;
  private released = false;
  private clickBuffers = new Map<string, AudioBuffer>();
  private clickLoad: Promise<void> | null = null;
  private metro: MetroRun | null = null;
  private pendingMetro: ClickPlan | null = null;

  constructor(
    ctx?: AudioContext,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
    private makeCtx: () => AudioContext = () => new AudioContext({ latencyHint: 0 }),
  ) {
    this.ctx = ctx ?? null;
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = this.makeCtx();
      if (this.outputDeviceId) {
        (this.ctx as SinkContext).setSinkId(this.outputDeviceId).catch(() => {
          this.outputDeviceId = null;
        });
      }
    }
    if (!this.master) {
      this.master = this.ctx.createGain();
      this.master.gain.value = this.masterVolume;
      this.connectOutput(this.ctx, this.master);
    }
    return this.ctx;
  }

  private connectOutput(ctx: AudioContext, master: GainNode): void {
    this.along = this.playAlong ? createPlayAlong(ctx, master) : null;
    master.connect(this.along?.output ?? ctx.destination);
  }

  setPlayAlong(on: boolean): void {
    if (on === this.playAlong) return;
    this.playAlong = on;
    if (!this.ctx || !this.master) return;
    this.master.disconnect();
    this.connectOutput(this.ctx, this.master);
  }

  outputLatencyMs(): number | null {
    if (!this.ctx) return null;
    const seconds = (this.ctx.baseLatency ?? 0) + (this.ctx.outputLatency ?? 0);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }

  async setOutputDevice(deviceId: string | null): Promise<void> {
    const id = deviceId && deviceId !== 'default' ? deviceId : null;
    this.outputDeviceId = id;
    if (!this.ctx) return;
    try {
      await (this.ctx as SinkContext).setSinkId(id ?? '');
    } catch (e) {
      this.outputDeviceId = null;
      await (this.ctx as SinkContext).setSinkId('').catch(() => {});
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  async listOutputDevices(): Promise<OutputDevice[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    const outputs = all.filter(
      (d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications',
    );
    return outputs.map((d, i) => ({ id: d.deviceId, label: d.label || t('Output device {number}', { number: i + 1 }) }));
  }

  currentKitId(): string | null {
    return this.kit?.id ?? null;
  }

  currentCredits(): string | null {
    return this.kit?.credits ?? null;
  }

  setMasterVolume(v: number): void {
    this.masterVolume = clamp(v, 0, 1);
    if (this.master) this.master.gain.value = this.masterVolume;
  }

  setPieceVolume(piece: DrumPieceId, v: number): void {
    this.pieceVolume.set(piece, clamp(v, 0, 1));
  }

  async loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void> {
    if (this.released) throw new CancelledError('Audio engine released');
    const ctx = this.ensureCtx();
    const token = ++this.loadSeq;
    const { kit, sampleUrl } = await fetchKitDefinition(this.fetchFn, kitId);
    const buffers = new Map<string, AudioBuffer>();
    const total = kit.samplePaths.length;
    let loaded = 0;
    let next = 0;
    let aborted = false;

    const loadOne = async (path: string): Promise<void> => {
      try {
        const res = await this.fetchFn(sampleUrl(path));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
        if (aborted) return;
        buffers.set(path, decoded);
      } catch (e) {
        aborted = true;
        throw new Error(t('Failed to load sample {path}: {error}', { path, error: messageOf(e) }));
      }
      loaded++;
      onProgress?.({ loaded, total });
    };
    const worker = async (): Promise<void> => {
      while (!aborted && next < total) await loadOne(kit.samplePaths[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(DECODE_CONCURRENCY, total) }, worker));

    if (token !== this.loadSeq) throw new CancelledError('Kit load superseded');
    this.kit = kit;
    this.buffers = buffers;
    this.rr = createRoundRobin();
    this.voices.clear();
    await this.ensureClicks(ctx);
  }

  // Loads any click sound not loaded yet, independently of the kit; a sound that fails is tried again next time.
  private ensureClicks(ctx: AudioContext): Promise<void> {
    if (ALL_CLICK_URLS.every((url) => this.clickBuffers.has(url))) return Promise.resolve();
    this.clickLoad ??= this.loadClicks(ctx).finally(() => {
      this.clickLoad = null;
    });
    return this.clickLoad;
  }

  private async loadClicks(ctx: AudioContext): Promise<void> {
    await Promise.all(
      ALL_CLICK_URLS.filter((url) => !this.clickBuffers.has(url)).map(async (url) => {
        try {
          const res = await this.fetchFn(url);
          if (res.ok) this.clickBuffers.set(url, await ctx.decodeAudioData(await res.arrayBuffer()));
        } catch {
          // A missing click sound only silences that sound.
        }
      }),
    );
  }

  hasKitHihat(): boolean {
    const path = kitHihatPath(this.kit);
    return path !== null && this.buffers.has(path);
  }

  startMetronome(plan: ClickPlan): void {
    if (this.released) return;
    const ctx = this.ensureCtx();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!this.metro && !this.clickPick(plan)) {
      // Wait for the click sounds rather than run silent beats; start anyway if they cannot load.
      this.pendingMetro = plan;
      void this.ensureClicks(ctx).then(() => {
        if (this.pendingMetro !== plan || this.released) return;
        this.pendingMetro = null;
        this.beginMetronome(ctx, plan);
      });
      return;
    }
    this.pendingMetro = null;
    if (!this.clickPick(plan)) void this.ensureClicks(ctx);
    this.beginMetronome(ctx, plan);
  }

  private beginMetronome(ctx: AudioContext, plan: ClickPlan): void {
    const m = this.metro;
    if (m) {
      m.clock.retempo(plan.bpm, ctx.currentTime);
      if (plan.beatsPerBar !== m.plan.beatsPerBar) m.barStart = m.next;
      m.plan = plan;
    } else {
      this.metro = {
        plan,
        clock: new BeatClock(ctx.currentTime + METRO_LEAD_S, plan.bpm),
        next: 0,
        barStart: 0,
        timer: setInterval(() => this.tickMetronome(), METRO_TICK_MS),
        pending: new Set(),
        heard: [],
      };
    }
    this.tickMetronome();
  }

  stopMetronome(): void {
    this.pendingMetro = null;
    const m = this.metro;
    if (!m) return;
    this.metro = null;
    clearInterval(m.timer);
    for (const source of m.pending) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
  }

  async metronomePosition(): Promise<BeatPosition | null> {
    const m = this.metro;
    if (!m || !this.ctx) return null;
    const heardNow = this.ctx.currentTime - (this.outputLatencyMs() ?? 0) / 1000;
    const last = [...m.heard].reverse().find((h) => h.time <= heardNow);
    return last ? { barBeat: last.barBeat, msSinceBeat: (heardNow - last.time) * 1000 } : null;
  }

  // Beats are scheduled ahead on the audio clock; a beat whose time has already passed is skipped, never played late.
  private tickMetronome(): void {
    const m = this.metro;
    const ctx = this.ctx;
    if (!m || !ctx) return;
    const now = ctx.currentTime;
    for (const k of m.clock.beatsIn(now, now + METRO_LOOKAHEAD_S)) {
      if (k < m.next) continue;
      m.next = k + 1;
      const barBeat = (k - m.barStart) % m.plan.beatsPerBar;
      const time = m.clock.beatTime(k);
      this.scheduleClick(ctx, m, barBeat === 0, time);
      m.heard = [...m.heard.slice(-7), { time, barBeat }];
    }
  }

  private scheduleClick(ctx: AudioContext, m: MetroRun, accent: boolean, when: number): void {
    const pick = this.clickPick(m.plan);
    if (!pick) return;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = m.plan.volume * (accent ? pick.accentGain : pick.beatGain);
    source.buffer = accent ? pick.accent : pick.beat;
    source.connect(gain);
    gain.connect(this.along?.output ?? ctx.destination);
    m.pending.add(source);
    source.onended = () => m.pending.delete(source);
    source.start(when);
  }

  private clickPick(plan: ClickPlan): ClickPick | null {
    const hatPath = plan.sound === 'kit-hihat' ? kitHihatPath(this.kit) : null;
    const hat = hatPath ? this.buffers.get(hatPath) : undefined;
    if (hat) return { accent: hat, beat: hat, accentGain: ACCENT_GAIN, beatGain: BEAT_GAIN };
    const urls = clickUrls(plan.sound === 'kit-hihat' ? 'click' : plan.sound);
    const accent = this.clickBuffers.get(urls.accent);
    const beat = this.clickBuffers.get(urls.beat);
    return accent && beat ? { accent, beat, accentGain: 1, beatGain: 1 } : null;
  }

  play(hit: PadHit, velocity: number): void {
    const kit = this.kit;
    if (!kit || this.released) return;
    const ctx = this.ensureCtx();
    const plan = planHit(kit, hit, velocity, this.rr, this.pieceVolume.get(hit.piece) ?? 1);
    const buffer = plan && this.buffers.get(plan.path);
    if (!plan || !buffer) return;
    const key = plan.key;

    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    if (plan.chokeGroup !== null) {
      for (const list of this.voices.values()) {
        for (const v of list) if (v.chokedBy === plan.chokeGroup) this.fade(v, CHOKE_FADE_MS / 1000);
      }
    }
    const list = this.voices.get(key) ?? [];
    const active = list.filter((v) => !v.fading);
    for (let i = 0; i <= active.length - MAX_VOICES_PER_SOUND; i++) this.fade(active[i]);

    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = plan.gain;
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.along?.input ?? this.master!);
    const voice: Voice = { source, gain, chokedBy: plan.chokedBy, fading: false };
    list.push(voice);
    this.voices.set(key, list);
    source.onended = () => {
      const cur = this.voices.get(key);
      if (!cur) return;
      const i = cur.indexOf(voice);
      if (i >= 0) cur.splice(i, 1);
    };
    source.start(0);
  }

  acquire(): void {
    this.released = false;
  }

  async release(): Promise<void> {
    this.stopMetronome();
    this.released = true;
    this.loadSeq++;
    this.kit = null;
    this.buffers = new Map();
    this.voices.clear();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.along = null;
    if (ctx && typeof ctx.close === 'function') await ctx.close().catch(() => {});
  }

  private fade(v: Voice, seconds = VOICE_FADE_S): void {
    if (v.fading) return;
    v.fading = true;
    const now = this.ctx!.currentTime;
    const g = v.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + seconds);
    v.source.stop(now + seconds);
  }
}
