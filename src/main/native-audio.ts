/**
 * Manages the native audio sidecar (native/bin/drum-engine.exe): spawns it lazily, writes one
 * command per line, and matches its one-line JSON replies to requests.
 *
 * Replies carry no id. The engine answers commands in order, so requests are queued and only one
 * is in flight at a time. Lines with an "event" key are unsolicited (device stopped/started/
 * rerouted, or a failed play/choke/master) and are never taken as a reply. play/choke/master are
 * fire-and-forget: they write a line and never wait.
 *
 * No Electron imports here, so this runs under Jest and in plain Node.
 */
import { spawn as nodeSpawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { sameDevice } from '../shared/device-label';

export type NativeMode = 'shared' | 'exclusive';

export interface NativeDevice {
  index: number;
  name: string;
  isDefault: boolean;
}

export interface NativeOpened {
  mode: NativeMode;
  device: string;
  periodFrames: number;
  periods: number;
  sampleRate: number;
  bufferMs: number;
}

export type NativeStats = Record<string, unknown> & Partial<Pick<NativeOpened, 'bufferMs' | 'periodFrames' | 'periods' | 'sampleRate'>>;

/** Events for the renderer. `exit` is expected after shutdown(), otherwise a crash. */
export type NativeEvent =
  | { type: 'stopped' }
  | { type: 'started' }
  | { type: 'rerouted' }
  | { type: 'exit'; code: number | null; expected: boolean };

/** missing: exe not found; crashed: the process died; timeout: no reply in time; failed: engine said error. */
export type NativeErrorCode = 'missing' | 'crashed' | 'timeout' | 'failed';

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

/** Splits a byte stream into lines (LF or CRLF), keeping partial lines between chunks. */
export class LineSplitter {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk;
    const parts = this.buf.split('\n');
    this.buf = parts.pop() ?? '';
    return parts.map((l) => l.replace(/\r$/, '')).filter((l) => l !== '');
  }
}

export const ENGINE_EXE = 'drum-engine.exe';

/** Choke fade for the hi-hat, same as the Web engine's VOICE_FADE_S (30 ms). */
export const CHOKE_FADE_MS = 30;

/** Dev: <repo>/native/bin; packaged: Forge extraResource puts it in resources/. Windows only. */
export function engineExePathFor(
  isPackaged: boolean,
  devRoot: string,
  resourcesPath: string,
  platform: string = process.platform,
): string | null {
  if (platform !== 'win32') return null;
  return isPackaged ? path.join(resourcesPath, ENGINE_EXE) : path.join(devRoot, 'native', 'bin', ENGINE_EXE);
}

/** Device index for a saved device name (indexes shift on hot-plug); -1 = system default. */
export function findDeviceIndex(devices: NativeDevice[], name: string | null): number {
  if (!name) return -1;
  const exact = devices.find((d) => d.name === name);
  if (exact) return exact.index;
  return devices.find((d) => sameDevice(d.name, name))?.index ?? -1;
}

/** Engine gain range is 0..16; plain decimal text, no exponent. Null for non-numbers. */
export function formatGain(g: number): string | null {
  if (typeof g !== 'number' || Number.isNaN(g)) return null;
  const clamped = Math.min(16, Math.max(0, g));
  return String(Number(clamped.toFixed(5)));
}

const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= 2 ** 31 - 1;

/** The bits of a ChildProcess this module uses (lets tests pass a fake). */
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
  // One big FLAC can take a while to decode and resample.
  load: 60_000,
  'unload-all': 10_000,
  close: 5_000,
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
  close: 'closed',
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
  child: SidecarChild;
}

export interface SidecarOptions {
  exePath: string | null;
  spawn?: SpawnFn;
  exists?: (p: string) => boolean;
  log?: (msg: string) => void;
}

export class NativeAudioSidecar {
  private child: SidecarChild | null = null;
  private queue: Pending[] = [];
  /** Replies still owed to requests that timed out; dropped when they arrive. */
  private stale = 0;
  private expectingExit = false;
  /** Set while shutdown() runs; new requests wait for it. */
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

  /** True when the engine executable is there (it may not be running yet). */
  available(): boolean {
    return this.opts.exePath !== null && this.exists(this.opts.exePath);
  }

  running(): boolean {
    return this.child !== null;
  }

  onEvent(cb: (e: NativeEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // --- Requests (wait for a reply) ---

  async devices(): Promise<NativeDevice[]> {
    return (await this.request('devices', 'devices')) as NativeDevice[];
  }

  /**
   * Opens by device name (looked up fresh, since indexes can shift); null = system default.
   * Shared mode falls back to the default when the name is not connected. Exclusive mode never
   * does: it would take over a device the user did not choose, so it fails instead.
   */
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

  async close(): Promise<void> {
    await this.request('close', 'close');
  }

  async ping(): Promise<boolean> {
    return (await this.request('ping', 'ping')) === true;
  }

  async stats(): Promise<NativeStats> {
    return (await this.request('stats', 'stats')) as NativeStats;
  }

  // --- Fire-and-forget (hot path). Dropped when the engine is not running; never spawns. ---

  /** One hit. chokeGroup >= 0 first fades that group (hi-hat), in the same write. */
  play(sampleId: number, gain: number, group: number, voiceKey: number, chokeGroup = -1): boolean {
    const g = formatGain(gain);
    if (!isInt(sampleId) || sampleId < 0 || g === null || !isInt(group) || !isInt(voiceKey)) return false;
    const play = `play ${sampleId} ${g} ${group} ${voiceKey}`;
    return this.send(isInt(chokeGroup) && chokeGroup >= 0 ? `choke ${chokeGroup} ${CHOKE_FADE_MS}\n${play}` : play);
  }

  choke(group: number, fadeMs: number): boolean {
    if (!isInt(group) || typeof fadeMs !== 'number' || !Number.isFinite(fadeMs) || fadeMs < 0 || fadeMs > 60_000) return false;
    return this.send(`choke ${group} ${Math.round(fadeMs)}`);
  }

  master(gain: number): boolean {
    const g = formatGain(gain);
    return g !== null && this.send(`master ${g}`);
  }

  // --- Lifecycle ---

  /**
   * Quits the engine (frees its memory and the device) and waits for it to exit, killing it if it
   * hangs. Requests queued before it are answered first; requests made meanwhile wait for the
   * old engine to be gone and then start a fresh one (never reported as a crash).
   */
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

  /**
   * App quit: ask the engine to quit and close its stdin (it also exits on EOF), then wait up to
   * `waitMs` for it to exit and kill it otherwise, so it is never left running.
   */
  async dispose(waitMs = 700): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.expectingExit = true;
    const exited = this.exitOf(child);
    // Fail what is pending now: the engine answers quit with bye, which must not be taken as a
    // reply to them, and the queued lines must not be written to a closed stdin.
    const pending = this.queue;
    this.queue = [];
    this.stale = pending.length > 0 ? 1 : 0; // the one in flight still answers; drop that line
    for (const p of pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new NativeAudioError('crashed', 'native engine is shutting down'));
    }
    try {
      child.stdin.write('quit\n');
      child.stdin.end();
    } catch {
      // already gone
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
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeout = new Promise<'timeout'>((r) => {
      timer = setTimeout(() => r('timeout'), ms);
    });
    const result = await Promise.race([exited, timeout]);
    if (timer) clearTimeout(timer);
    if (result === 'timeout' && this.child === child) {
      child.kill();
      // TerminateProcess normally ends it at once; never wait forever if no exit event comes.
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const afterKill = await Promise.race([
        exited,
        new Promise<'timeout'>((r) => {
          killTimer = setTimeout(() => r('timeout'), 1_000);
        }),
      ]);
      if (killTimer) clearTimeout(killTimer);
      if (afterKill === 'timeout') this.onExit(child, null, 'did not exit after kill');
    }
  }

  // --- Internals ---

  private emit(e: NativeEvent): void {
    for (const cb of this.listeners) cb(e);
  }

  private ensureChild(): SidecarChild {
    if (this.child) return this.child;
    if (!this.available()) {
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
    return child;
  }

  private request(cmd: RequestCmd, line: string): Promise<unknown> {
    if (this.stopping) return this.stopping.then(() => this.request(cmd, line));
    return this.enqueue(cmd, line);
  }

  private enqueue(cmd: RequestCmd, line: string): Promise<unknown> {
    let child: SidecarChild;
    try {
      child = this.ensureChild();
    } catch (e) {
      return Promise.reject(e);
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ line, cmd, resolve, reject, timer: null, child });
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
      p.child.stdin.write(`${p.line}\n`);
    } catch (e) {
      this.log(`write failed: ${e instanceof Error ? e.message : String(e)}`);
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
        // Throttled: a burst of failed plays must not flood the log.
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
      // dispose() writes quit without a request; its bye is expected.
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

  private onExit(child: SidecarChild, code: number | null, error: string | null): void {
    if (this.child !== child) return;
    this.child = null;
    const expected = this.expectingExit;
    this.expectingExit = false;
    const pending = this.queue;
    this.queue = [];
    this.stale = 0;
    const why = error ? `native engine failed to run: ${error}` : `native engine exited (code ${code})`;
    for (const p of pending) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new NativeAudioError('crashed', why));
    }
    if (!expected) this.log(why);
    this.emit({ type: 'exit', code, expected });
  }
}
