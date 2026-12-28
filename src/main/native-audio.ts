import { CHOKE_FADE_MS } from '../shared/choke';
import { spawn as nodeSpawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { findDevice } from '../shared/device-label';
import { messageOf } from '../shared/errors';
import type { NativeDevice, NativeErrorCode, NativeEvent, NativeMode, NativeOpened, NativeStats, NativeStatus } from '../shared/ipc';
import { clamp } from '../shared/parse';

export class NativeAudioError extends Error {
  constructor(readonly code: NativeErrorCode, message: string) {
    super(message);
    this.name = 'NativeAudioError';
  }
}

export type ParsedLine =
  | { kind: 'event'; event: 'stopped' | 'started' | 'rerouted' }
  | { kind: 'error-event'; cmd: string; message: string }
  | { kind: 'reply'; data: Record<string, unknown> }
  | { kind: 'invalid'; line: string };

const DEVICE_EVENTS = new Set(['stopped', 'started', 'rerouted']);

export function parseLine(line: string): ParsedLine {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return { kind: 'invalid', line };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { kind: 'invalid', line };
  const obj = data as Record<string, unknown>;
  if ('event' in obj) {
    if (obj.event === 'error') {
      return { kind: 'error-event', cmd: String(obj.cmd ?? ''), message: String(obj.error ?? '') };
    }
    if (typeof obj.event === 'string' && DEVICE_EVENTS.has(obj.event)) {
      return { kind: 'event', event: obj.event as 'stopped' | 'started' | 'rerouted' };
    }
    return { kind: 'invalid', line };
  }
  return { kind: 'reply', data: obj };
}

export class LineSplitter {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk;
    const parts = this.buf.split('\n');
    this.buf = parts.pop() ?? '';
    return parts.map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');
  }
}

const ENGINE_FILES: Record<string, string> = { win32: 'drum-engine.exe', darwin: 'drum-engine' };

export { CHOKE_FADE_MS };

export function engineExePathFor(
  isPackaged: boolean,
  devRoot: string,
  resourcesPath: string,
  platform: string = process.platform,
): string | null {
  const file = ENGINE_FILES[platform];
  if (!file) return null;
  return isPackaged ? path.join(resourcesPath, file) : path.join(devRoot, 'native', 'bin', file);
}

export function findDeviceIndex(devices: NativeDevice[], name: string | null): number {
  if (!name) return -1;
  return findDevice(devices, name, (d) => d.name)?.index ?? -1;
}

export function formatGain(g: number): string | null {
  if (typeof g !== 'number' || Number.isNaN(g)) return null;
  return String(Number(clamp(g, 0, 16).toFixed(5)));
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= 2 ** 31 - 1;

export interface SidecarChild {
  stdin: { write(s: string): boolean; end(): void; on(ev: 'error', cb: (e: Error) => void): unknown };
  stdout: { setEncoding(e: BufferEncoding): unknown; on(ev: 'data', cb: (chunk: string) => void): unknown };
  stderr: { setEncoding(e: BufferEncoding): unknown; on(ev: 'data', cb: (chunk: string) => void): unknown };
  on(ev: 'exit', cb: (code: number | null) => void): unknown;
  on(ev: 'error', cb: (e: Error) => void): unknown;
  kill(): boolean;
}

export type SpawnFn = (exePath: string) => SidecarChild;

const defaultSpawn: SpawnFn = (exe) =>
  nodeSpawn(exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }) as unknown as SidecarChild;

const TIMEOUT_MS = {
  devices: 5_000,
  open: 10_000,
  load: 60_000,
  'unload-all': 10_000,
  ping: 3_000,
  stats: 3_000,
  quit: 2_000,
} as const;
type RequestCmd = keyof typeof TIMEOUT_MS;

const REPLY_KEY: Record<RequestCmd, string> = {
  devices: 'devices',
  open: 'opened',
  load: 'loaded',
  'unload-all': 'unloaded',
  ping: 'pong',
  stats: 'stats',
  quit: 'bye',
};

interface Pending {
  line: string;
  cmd: RequestCmd;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface SidecarOptions {
  exePath: string | null;
  spawn?: SpawnFn;
  exists?: (p: string) => boolean;
  log?: (msg: string) => void;
}

async function settledWithin(p: Promise<void>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<false>((r) => {
    timer = setTimeout(() => r(false), ms);
  });
  const settled = await Promise.race([p.then(() => true), timeout]);
  clearTimeout(timer);
  return settled;
}

export class NativeAudioSidecar {
  private child: SidecarChild | null = null;
  private queue: Pending[] = [];
  private stale = 0;
  private expectingExit = false;
  private stopping: Promise<void> | null = null;
  private errorEvents = 0;
  private readonly listeners = new Set<(e: NativeEvent) => void>();
  private readonly spawnFn: SpawnFn;
  private readonly exists: (p: string) => boolean;
  private readonly log: (msg: string) => void;

  constructor(private readonly opts: SidecarOptions) {
    this.spawnFn = opts.spawn ?? defaultSpawn;
    this.exists = opts.exists ?? ((p) => fs.existsSync(p));
    this.log = opts.log ?? ((m) => console.warn(`[native-audio] ${m}`));
  }

  status(): NativeStatus {
    if (this.opts.exePath === null) return 'unsupported';
    return this.exists(this.opts.exePath) ? 'ready' : 'missing';
  }

  running(): boolean {
    return this.child !== null;
  }

  onEvent(cb: (e: NativeEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async devices(): Promise<NativeDevice[]> {
    return (await this.request('devices', 'devices')) as NativeDevice[];
  }

  async open(mode: NativeMode, deviceName: string | null): Promise<NativeOpened> {
    if (mode !== 'shared' && mode !== 'exclusive') throw new NativeAudioError('failed', `bad mode: ${String(mode)}`);
    const index = deviceName ? findDeviceIndex(await this.devices(), deviceName) : -1;
    if (mode === 'exclusive' && deviceName && index < 0) {
      throw new NativeAudioError('failed', 'not connected');
    }
    return (await this.request('open', `open ${mode} ${index}`)) as NativeOpened;
  }

  async load(sampleId: number, absPath: string): Promise<number> {
    if (!isInt(sampleId) || sampleId < 0) throw new NativeAudioError('failed', 'load: bad sample id');
    if (typeof absPath !== 'string' || !absPath || /[\r\n\0]/.test(absPath)) {
      throw new NativeAudioError('failed', 'load: bad path');
    }
    const reply = await this.request('load', `load ${sampleId} ${absPath}`);
    return Number((reply as Record<string, unknown>).frames ?? 0);
  }

  async unloadAll(): Promise<number> {
    return Number(await this.request('unload-all', 'unload-all'));
  }

  async ping(): Promise<boolean> {
    return (await this.request('ping', 'ping')) === true;
  }

  async stats(): Promise<NativeStats> {
    return (await this.request('stats', 'stats')) as NativeStats;
  }

  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup = -1): boolean {
    const g = formatGain(gain);
    if (!isInt(sampleId) || sampleId < 0 || g === null || !isInt(group) || !isInt(voiceKey)) return false;
    const play = `play ${sampleId} ${g} ${group} ${voiceKey}`;
    return this.send(isInt(chokeGroup) && chokeGroup >= 0 ? `choke ${chokeGroup} ${CHOKE_FADE_MS}\n${play}` : play);
  }

  master(gain: number): boolean {
    const g = formatGain(gain);
    return g !== null && this.send(`master ${g}`);
  }

  playAlong(on: boolean): boolean {
    return this.send(`play-along ${on ? 1 : 0}`);
  }

  metro(bpm: number, beats: number, accentId: number, beatId: number, accentGain: number, beatGain: number): boolean {
    const ga = formatGain(accentGain);
    const gb = formatGain(beatGain);
    const isId = (id: number): boolean => isInt(id) && id >= 0;
    if (!(bpm >= 30 && bpm <= 300) || !isInt(beats) || beats < 1 || beats > 16 || !isId(accentId) || !isId(beatId)) return false;
    if (ga === null || gb === null || accentGain > 16 || beatGain > 16) return false;
    return this.send(`metro ${Number(bpm.toFixed(3))} ${beats} ${accentId} ${beatId} ${ga} ${gb}`);
  }

  metroStop(): boolean {
    return this.send('metro-stop');
  }

  shutdown(): Promise<void> {
    if (this.stopping) return this.stopping;
    const child = this.child;
    if (!child) return Promise.resolve();
    this.expectingExit = true;
    this.stopping = (async () => {
      const exited = this.exitOf(child);
      await this.enqueue('quit', 'quit').catch(() => {});
      await this.waitOrKill(child, exited, 1_000);
    })().finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  async dispose(waitMs = 700): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.expectingExit = true;
    const exited = this.exitOf(child);
    this.stale = this.queue.length > 0 ? 1 : 0;
    this.failPending('native engine is shutting down');
    try {
      child.stdin.write('quit\n');
      child.stdin.end();
    } catch {
    }
    await this.waitOrKill(child, exited, waitMs);
  }

  private exitOf(child: SidecarChild): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.child !== child) resolve();
      else child.on('exit', () => resolve());
    });
  }

  private async waitOrKill(child: SidecarChild, exited: Promise<void>, ms: number): Promise<void> {
    if ((await settledWithin(exited, ms)) || this.child !== child) return;
    child.kill();
    if (!(await settledWithin(exited, 1_000))) this.onExit(child, null, 'did not exit after kill');
  }

  private emit(e: NativeEvent): void {
    for (const cb of this.listeners) cb(e);
  }

  private ensureChild(): void {
    if (this.child) return;
    if (this.status() !== 'ready') {
      throw new NativeAudioError('missing', 'Native engine not built (npm run build:engine)');
    }
    const child = this.spawnFn(this.opts.exePath!);
    this.child = child;
    this.stale = 0;
    this.expectingExit = false;
    const lines = new LineSplitter();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (this.child !== child) return;
      for (const line of lines.push(chunk)) this.onLine(line);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => this.log(`stderr: ${String(chunk).trim()}`));
    child.stdin.on('error', (e) => this.log(`stdin: ${e.message}`));
    child.on('error', (e) => this.onExit(child, null, e.message));
    child.on('exit', (code) => this.onExit(child, code, null));
  }

  private request(cmd: RequestCmd, line: string): Promise<unknown> {
    if (this.stopping) return this.stopping.then(() => this.request(cmd, line));
    return this.enqueue(cmd, line);
  }

  private enqueue(cmd: RequestCmd, line: string): Promise<unknown> {
    try {
      this.ensureChild();
    } catch (e) {
      return Promise.reject(e);
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ line, cmd, resolve, reject, timer: null });
      if (this.queue.length === 1) this.dispatch();
    });
  }

  private dispatch(): void {
    const p = this.queue[0];
    if (!p) return;
    p.timer = setTimeout(() => {
      this.stale++;
      this.queue.shift();
      p.reject(new NativeAudioError('timeout', `native engine did not answer "${p.cmd}" in time`));
      this.dispatch();
    }, TIMEOUT_MS[p.cmd]);
    try {
      this.child?.stdin.write(`${p.line}\n`);
    } catch (e) {
      this.log(`write failed: ${messageOf(e)}`);
    }
  }

  private send(line: string): boolean {
    const child = this.child;
    if (!child || this.stopping || this.expectingExit) return false;
    try {
      child.stdin.write(`${line}\n`);
      return true;
    } catch {
      return false;
    }
  }

  private onLine(line: string): void {
    const parsed = parseLine(line);
    switch (parsed.kind) {
      case 'event':
        this.emit({ type: parsed.event });
        return;
      case 'error-event':
        if (this.errorEvents++ % 100 < 5) this.log(`${parsed.cmd} failed: ${parsed.message}`);
        return;
      case 'invalid':
        this.log(`unexpected line: ${line.slice(0, 200)}`);
        return;
      case 'reply':
        break;
    }
    if (this.stale > 0) {
      this.stale--;
      return;
    }
    const p = this.queue.shift();
    if (!p) {
      if (!('bye' in parsed.data)) this.log(`reply with no request: ${line.slice(0, 200)}`);
      return;
    }
    if (p.timer) clearTimeout(p.timer);
    const data = parsed.data;
    if (typeof data.error === 'string') p.reject(new NativeAudioError('failed', data.error));
    else if (REPLY_KEY[p.cmd] in data) p.resolve(p.cmd === 'load' ? data : data[REPLY_KEY[p.cmd]]);
    else p.reject(new NativeAudioError('failed', `unexpected reply to ${p.cmd}: ${line.slice(0, 200)}`));
    this.dispatch();
  }

  private failPending(why: string): void {
    const pending = this.queue;
    this.queue = [];
    for (const p of pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new NativeAudioError('crashed', why));
    }
  }

  private onExit(child: SidecarChild, code: number | null, error: string | null): void {
    if (this.child !== child) return;
    this.child = null;
    const expected = this.expectingExit;
    this.expectingExit = false;
    this.stale = 0;
    const why = error ? `native engine failed to run: ${error}` : `native engine exited (code ${code})`;
    this.failPending(why);
    if (!expected) this.log(why);
    this.emit({ type: 'exit', code, expected });
  }
}
