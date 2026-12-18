import { DrumPieceId } from '../drums/drum-types';
import { PadHit } from '../pads/pad-types';
import { parseSfz } from './sfz-parser';
import {
  KitDefinition,
  KitMapping,
  RoundRobin,
  SoundKey,
  buildKit,
  createRoundRobin,
  pickSample,
  soundKeyFor,
} from './kit-model';

export interface LoadProgress {
  loaded: number;
  total: number;
}

export interface AudioEngine {
  loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void>;
  play(hit: PadHit, velocity: number): void;
  setMasterVolume(v: number): void;
  setPieceVolume(piece: DrumPieceId, v: number): void;
  currentKitId(): string | null;
  currentCredits(): string | null;
  /** Audio output latency the browser reports (base + output), in ms; null before audio starts. */
  outputLatencyMs(): number | null;
  /** Route output to a device id; null or 'default' is the system default. Rejects if the device is unavailable. */
  setOutputDevice(deviceId: string | null): Promise<void>;
  /** Audio output devices, without the Default/Communications duplicates. */
  listOutputDevices(): Promise<OutputDevice[]>;
}

export interface OutputDevice {
  id: string;
  label: string;
}

export const MAX_VOICES_PER_SOUND = 8;
export const VOICE_FADE_S = 0.03;
const DECODE_CONCURRENCY = 6;

export function velocityToGain(velocity: number): number {
  return Math.min(1, Math.max(0, Math.pow(velocity / 127, 1.6)));
}

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  chokedBy: number | null;
  fading: boolean;
}

/** AudioContext.setSinkId is not in this TS lib yet. */
type SinkContext = AudioContext & { setSinkId(id: string): Promise<void> };

const seg = (path: string) => path.split('/').map(encodeURIComponent).join('/');

export class WebAudioEngine implements AudioEngine {
  private ctx: AudioContext | null;
  private master: GainNode | null = null;
  private masterVolume = 1;
  private pieceVolume = new Map<DrumPieceId, number>();
  private kit: KitDefinition | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private rr: RoundRobin = createRoundRobin();
  private voices = new Map<SoundKey, Voice[]>();
  private loadSeq = 0;
  private outputDeviceId: string | null = null;

  constructor(ctx?: AudioContext, private fetchFn: typeof fetch = (...a) => fetch(...a)) {
    this.ctx = ctx ?? null;
  }

  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      // latencyHint 0 asks for the smallest buffer the device allows. 'interactive' left some
      // outputs (e.g. S/PDIF) at 42 ms where 0 gets 12 ms; 0 was never worse in measurements.
      this.ctx = new AudioContext({ latencyHint: 0 });
      if (this.outputDeviceId) {
        // Context exists now: apply the remembered device; on failure stay on the default.
        (this.ctx as SinkContext).setSinkId(this.outputDeviceId).catch(() => {
          this.outputDeviceId = null;
        });
      }
    }
    if (!this.master) {
      this.master = this.ctx.createGain();
      this.master.gain.value = this.masterVolume;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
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
    return outputs.map((d, i) => ({ id: d.deviceId, label: d.label || `Output device ${i + 1}` }));
  }

  currentKitId(): string | null {
    return this.kit?.id ?? null;
  }

  currentCredits(): string | null {
    return this.kit?.credits ?? null;
  }

  setMasterVolume(v: number): void {
    this.masterVolume = Math.min(1, Math.max(0, v));
    if (this.master) this.master.gain.value = this.masterVolume;
  }

  setPieceVolume(piece: DrumPieceId, v: number): void {
    this.pieceVolume.set(piece, Math.min(1, Math.max(0, v)));
  }

  async loadKit(kitId: string, onProgress?: (p: LoadProgress) => void): Promise<void> {
    const ctx = this.ensureCtx();
    const token = ++this.loadSeq;
    const base = `kit://${kitId}`;
    const mappingRes = await this.fetchFn(`${base}/drumcompanion.json`);
    if (!mappingRes.ok) throw new Error(`Failed to load kit mapping: ${kitId}`);
    const mapping = (await mappingRes.json()) as KitMapping;
    const sfzRes = await this.fetchFn(`${base}/${seg(mapping.sfz)}`);
    if (!sfzRes.ok) throw new Error(`Failed to load SFZ: ${mapping.sfz}`);
    const kit = buildKit(mapping, parseSfz(await sfzRes.text()));

    const slash = mapping.sfz.lastIndexOf('/');
    const dir = slash >= 0 ? `${seg(mapping.sfz.slice(0, slash))}/` : '';
    const buffers = new Map<string, AudioBuffer>();
    const total = kit.samplePaths.length;
    let loaded = 0;
    let next = 0;
    let aborted = false;

    const loadOne = async (path: string): Promise<void> => {
      const url = `${base}/${dir}${seg(path.replace(/\\/g, '/'))}`;
      try {
        const res = await this.fetchFn(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
        if (aborted) return;
        buffers.set(path, decoded);
      } catch (e) {
        aborted = true;
        throw new Error(`Failed to load sample ${path}: ${e instanceof Error ? e.message : String(e)}`);
      }
      loaded++;
      onProgress?.({ loaded, total });
    };
    const worker = async (): Promise<void> => {
      while (!aborted && next < total) await loadOne(kit.samplePaths[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(DECODE_CONCURRENCY, total) }, worker));

    if (token !== this.loadSeq) throw new Error('Kit load superseded');
    this.kit = kit;
    this.buffers = buffers;
    this.rr = createRoundRobin();
    this.voices.clear();
  }

  play(hit: PadHit, velocity: number): void {
    const kit = this.kit;
    if (!kit) return;
    const ctx = this.ensureCtx();
    const key = soundKeyFor(kit, hit);
    if (!key) return;
    const picked = pickSample(kit, key, velocity, this.rr);
    const buffer = picked && this.buffers.get(picked.path);
    if (!picked || !buffer) return;
    const sound = kit.sounds.get(key)!;

    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    if (sound.chokeGroup !== null) {
      for (const list of this.voices.values()) {
        for (const v of list) if (v.chokedBy === sound.chokeGroup) this.fade(v);
      }
    }
    const list = this.voices.get(key) ?? [];
    const active = list.filter((v) => !v.fading);
    for (let i = 0; i <= active.length - MAX_VOICES_PER_SOUND; i++) this.fade(active[i]);

    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value =
      velocityToGain(velocity) *
      Math.pow(10, picked.volumeDb / 20) *
      (this.pieceVolume.get(hit.piece) ?? 1);
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.master!);
    const voice: Voice = { source, gain, chokedBy: sound.chokedBy, fading: false };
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

  private fade(v: Voice): void {
    if (v.fading) return;
    v.fading = true;
    const now = this.ctx!.currentTime;
    const g = v.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + VOICE_FADE_S);
    v.source.stop(now + VOICE_FADE_S);
  }
}
