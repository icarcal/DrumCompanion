/** @jest-environment node */
import { EventEmitter } from 'events';
import * as path from 'path';
import {
  CHOKE_FADE_MS,
  LineSplitter,
  NativeAudioError,
  NativeAudioSidecar,
  SidecarChild,
  engineExePathFor,
  findDeviceIndex,
  formatGain,
  parseLine,
} from '../native-audio';
import type { NativeEvent } from '../../shared/ipc';

describe('parseLine', () => {
  it('surfaces unsolicited device events', () => {
    expect(parseLine('{"event":"stopped"}')).toEqual({ kind: 'event', event: 'stopped' });
    expect(parseLine('{"event":"rerouted"}')).toEqual({ kind: 'event', event: 'rerouted' });
  });

  it('surfaces the re-plug event', () => {
    expect(parseLine('{"event":"started"}')).toEqual({ kind: 'event', event: 'started' });
  });

  it('turns fire-and-forget failures into error events, never replies', () => {
    expect(parseLine('{"event":"error","cmd":"play","error":"play: sample not loaded"}')).toEqual({
      kind: 'error-event',
      cmd: 'play',
      message: 'play: sample not loaded',
    });
    expect(parseLine('{"event":"error","cmd":"line","error":"line too long"}')).toEqual({
      kind: 'error-event',
      cmd: 'line',
      message: 'line too long',
    });
  });

  it('ignores unknown events instead of treating them as replies', () => {
    expect(parseLine('{"event":"future-thing"}')).toEqual({ kind: 'invalid', line: '{"event":"future-thing"}' });
  });

  it('treats other errors and objects as replies', () => {
    expect(parseLine('{"error":"open exclusive failed: busy"}')).toEqual({
      kind: 'reply',
      data: { error: 'open exclusive failed: busy' },
    });
    expect(parseLine('{"pong":true}')).toEqual({ kind: 'reply', data: { pong: true } });
  });

  it('flags lines that are not JSON objects', () => {
    expect(parseLine('hello')).toEqual({ kind: 'invalid', line: 'hello' });
    expect(parseLine('[1]')).toEqual({ kind: 'invalid', line: '[1]' });
    expect(parseLine('')).toEqual({ kind: 'invalid', line: '' });
  });
});

describe('LineSplitter', () => {
  it('joins partial chunks and splits on LF or CRLF', () => {
    const s = new LineSplitter();
    expect(s.push('{"a":')).toEqual([]);
    expect(s.push('1}\r\n{"b":2}\n{"c"')).toEqual(['{"a":1}', '{"b":2}']);
    expect(s.push(':3}\n\n')).toEqual(['{"c":3}']);
  });
});

describe('engineExePathFor', () => {
  it('uses native/bin in dev and resources when packaged, on Windows and macOS', () => {
    expect(engineExePathFor(false, 'C:/repo', 'C:/app/resources', 'win32')).toBe(
      path.join('C:/repo', 'native', 'bin', 'drum-engine.exe'),
    );
    expect(engineExePathFor(true, 'C:/repo', 'C:/app/resources', 'win32')).toBe(
      path.join('C:/app/resources', 'drum-engine.exe'),
    );
    expect(engineExePathFor(false, '/repo', '/res', 'darwin')).toBe(path.join('/repo', 'native', 'bin', 'drum-engine'));
    expect(engineExePathFor(true, '/repo', '/res', 'darwin')).toBe(path.join('/res', 'drum-engine'));
    expect(engineExePathFor(false, '/repo', '/res', 'linux')).toBeNull();
    expect(new NativeAudioSidecar({ exePath: null }).status()).toBe('unsupported');
  });
});

describe('findDeviceIndex', () => {
  const list = [
    { index: 0, name: 'Speakers (USB Advanced Audio Device)', isDefault: false },
    { index: 1, name: 'Speakers (HECATE G1500 BAR)', isDefault: true },
  ];
  it('matches by name, not by position', () => {
    expect(findDeviceIndex(list, 'Speakers (HECATE G1500 BAR)')).toBe(1);
    expect(findDeviceIndex(list, 'speakers (hecate g1500 bar)')).toBe(1);
  });
  it('matches a Chromium label with vid:pid or a prefix to the native name', () => {
    expect(findDeviceIndex(list, 'Speakers (HECATE G1500 BAR) (35bb:b001)')).toBe(1);
    expect(findDeviceIndex(list, 'Default - Speakers (USB Advanced Audio Device) (0d8c:016c)')).toBe(0);
  });
  it('returns -1 (system default) for null or an unknown name', () => {
    expect(findDeviceIndex(list, null)).toBe(-1);
    expect(findDeviceIndex(list, 'Gone')).toBe(-1);
  });
});

describe('formatGain', () => {
  it('clamps to the engine range and never uses exponent notation', () => {
    expect(formatGain(0)).toBe('0');
    expect(formatGain(0.5)).toBe('0.5');
    expect(formatGain(1e-9)).toBe('0');
    expect(formatGain(99)).toBe('16');
    expect(formatGain(-1)).toBe('0');
    expect(formatGain(NaN)).toBeNull();
  });
});

class FakeChild extends EventEmitter {
  written: string[] = [];
  stdin = {
    write: jest.fn((s: string) => {
      this.written.push(s);
      return true;
    }),
    end: jest.fn(),
    on: jest.fn(),
  };
  stdout = Object.assign(new EventEmitter(), { setEncoding: jest.fn() });
  stderr = Object.assign(new EventEmitter(), { setEncoding: jest.fn() });
  kill = jest.fn(() => {
    this.emit('exit', null);
    return true;
  });
  reply(line: string): void {
    this.stdout.emit('data', `${line}\n`);
  }
}

function setup(exists = true) {
  const children: FakeChild[] = [];
  const spawn = jest.fn(() => {
    const c = new FakeChild();
    children.push(c);
    return c as unknown as SidecarChild;
  });
  const events: NativeEvent[] = [];
  const sidecar = new NativeAudioSidecar({
    exePath: 'C:/x/drum-engine.exe',
    spawn,
    exists: () => exists,
    log: () => {},
  });
  sidecar.onEvent((e) => events.push(e));
  const child = (): FakeChild => children[children.length - 1];
  return { sidecar, spawn, children, child, events };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('NativeAudioSidecar', () => {
  afterEach(() => jest.useRealTimers());

  it('spawns lazily on the first request, not on fire-and-forget commands', async () => {
    const { sidecar, spawn, child } = setup();
    expect(sidecar.play(0, 0, -1, 1)).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    const p = sidecar.ping();
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(child().written).toEqual(['ping\n']);
    child().reply('{"pong":true}');
    await expect(p).resolves.toBe(true);
  });

  it('keeps one request in flight and answers them in order', async () => {
    const { sidecar, child } = setup();
    const a = sidecar.devices();
    const b = sidecar.unloadAll();
    expect(child().written).toEqual(['devices\n']);
    child().reply('{"devices":[{"index":0,"name":"A","isDefault":true}]}');
    await expect(a).resolves.toEqual([{ index: 0, name: 'A', isDefault: true }]);
    expect(child().written).toEqual(['devices\n', 'unload-all\n']);
    child().reply('{"unloaded":3}');
    await expect(b).resolves.toBe(3);
  });

  it('skips unsolicited events and error events while a request waits', async () => {
    const { sidecar, child, events } = setup();
    const p = sidecar.ping();
    child().reply('{"event":"rerouted"}');
    child().reply('{"event":"error","cmd":"play","error":"play: sample not loaded"}');
    child().reply('{"event":"started"}');
    child().stdout.emit('data', '{"event":"stop');
    child().stdout.emit('data', 'ped"}\n{"pong":true}\n');
    await expect(p).resolves.toBe(true);
    expect(events).toEqual([{ type: 'rerouted' }, { type: 'started' }, { type: 'stopped' }]);
  });

  it('rejects with the engine message on an error reply', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.load(4, 'C:/k/a.wav');
    expect(child().written).toEqual(['load 4 C:/k/a.wav\n']);
    child().reply('{"error":"load: cannot decode: Resource does not exist"}');
    await expect(p).rejects.toMatchObject({ code: 'failed', message: 'load: cannot decode: Resource does not exist' });
  });

  it('on timeout rejects, drops the late reply and keeps the next request in sync', async () => {
    jest.useFakeTimers();
    const { sidecar, child } = setup();
    const slow = sidecar.ping();
    const next = sidecar.stats();
    jest.advanceTimersByTime(3_001);
    await expect(slow).rejects.toMatchObject({ code: 'timeout' });
    expect(child().written).toEqual(['ping\n', 'stats\n']);
    child().reply('{"pong":true}');
    child().reply('{"stats":{"open":false}}');
    await expect(next).resolves.toEqual({ open: false });
  });

  it('opens the device by name: lists devices, then opens that index', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.open('exclusive', 'Speakers (HECATE G1500 BAR)');
    child().reply(
      '{"devices":[{"index":0,"name":"Other","isDefault":false},{"index":1,"name":"Speakers (HECATE G1500 BAR)","isDefault":true}]}',
    );
    await flush();
    expect(child().written).toEqual(['devices\n', 'open exclusive 1\n']);
    child().reply(
      '{"opened":{"mode":"exclusive","device":"Speakers (HECATE G1500 BAR)","periodFrames":128,"periods":2,"sampleRate":48000,"bufferMs":5.33}}',
    );
    await expect(p).resolves.toMatchObject({ mode: 'exclusive', bufferMs: 5.33, periodFrames: 128 });
  });

  it('opens the default device when the saved name is not connected', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.open('shared', 'Unplugged headphones');
    child().reply('{"devices":[{"index":0,"name":"A","isDefault":true}]}');
    await flush();
    expect(child().written[1]).toBe('open shared -1\n');
    child().reply('{"error":"open shared failed: x"}');
    await expect(p).rejects.toMatchObject({ code: 'failed' });
  });

  it('Ultra low never takes over a device the user did not choose: a missing name fails', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.open('exclusive', 'Unplugged headphones');
    child().reply('{"devices":[{"index":0,"name":"A","isDefault":true}]}');
    await expect(p).rejects.toMatchObject({ code: 'failed', message: 'not connected' });
    expect(child().written).toEqual(['devices\n']);
  });

  it('exclusive on the system default (no saved name) opens -1', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.open('exclusive', null);
    expect(child().written).toEqual(['open exclusive -1\n']);
    child().reply('{"opened":{"mode":"exclusive","device":"A","periodFrames":128,"periods":2,"sampleRate":48000,"bufferMs":5.33}}');
    await expect(p).resolves.toMatchObject({ device: 'A' });
  });

  it('a hit with a choke group writes choke then play in one write', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.ping();
    child().reply('{"pong":true}');
    await p;
    expect(sidecar.play(2, 0, -1, 4, 1)).toBe(true);
    expect(child().written[1]).toBe(`choke 1 ${CHOKE_FADE_MS}\nplay 2 0 -1 4\n`);
    expect(sidecar.play(2, 0, -1, 4, -1)).toBe(true);
    expect(child().written[2]).toBe('play 2 0 -1 4\n');
  });

  it('formats and validates the hot-path commands', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.ping();
    child().reply('{"pong":true}');
    await p;
    expect(sidecar.play(3, 0.5, -1, 7)).toBe(true);
    expect(sidecar.play(3, 40, 2, 7)).toBe(true);
    expect(sidecar.master(0.8)).toBe(true);
    expect(sidecar.playAlong(true)).toBe(true);
    expect(sidecar.playAlong(false)).toBe(true);
    expect(sidecar.play(1.5, 0, -1, 1)).toBe(false);
    expect(sidecar.play(1, NaN, -1, 1)).toBe(false);
    expect(child().written.slice(1)).toEqual(['play 3 0.5 -1 7\n', 'play 3 16 2 7\n', 'master 0.8\n', 'play-along 1\n', 'play-along 0\n']);
  });

  it('writes metronome commands and refuses bad values without writing', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.ping();
    child().reply('{"pong":true}');
    await p;
    expect(sidecar.metro(120, 4, 16376, 16377, 0.8, 0.8)).toBe(true);
    expect(sidecar.metroStop()).toBe(true);
    const bad: [number, number, number, number, number, number][] = [
      [NaN, 4, 1, 2, 1, 1],
      [29, 4, 1, 2, 1, 1],
      [301, 4, 1, 2, 1, 1],
      [120, 0, 1, 2, 1, 1],
      [120, 17, 1, 2, 1, 1],
      [120, 4, 1.5, 2, 1, 1],
      [120, 4, 1, -1, 1, 1],
      [120, 4, 1, 2, 17, 1],
      [120, 4, 1, 2, 1, NaN],
    ];
    for (const args of bad) {
      expect(sidecar.metro(...args)).toBe(false);
    }
    expect(child().written.slice(1)).toEqual(['metro 120 4 16376 16377 0.8 0.8\n', 'metro-stop\n']);
  });

  it('sends no metronome command before the engine runs or after it exits', async () => {
    const { sidecar, spawn, child } = setup();
    expect(sidecar.metro(120, 4, 1, 2, 1, 1)).toBe(false);
    expect(sidecar.metroStop()).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
    const p = sidecar.ping();
    child().emit('exit', 1);
    await expect(p).rejects.toMatchObject({ code: 'crashed' });
    expect(sidecar.metro(120, 4, 1, 2, 1, 1)).toBe(false);
    expect(child().written).toEqual(['ping\n']);
  });

  it('refuses a load path with a line break', async () => {
    const { sidecar, spawn } = setup();
    await expect(sidecar.load(0, 'C:/a\nquit')).rejects.toBeInstanceOf(NativeAudioError);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('reports a missing executable without spawning', async () => {
    const { sidecar, spawn } = setup(false);
    expect(sidecar.status()).toBe('missing');
    await expect(sidecar.devices()).rejects.toMatchObject({ code: 'missing' });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('on a crash rejects pending requests, notifies, and respawns only on the next request', async () => {
    const { sidecar, child, children, events } = setup();
    const p = sidecar.ping();
    child().emit('exit', 3);
    await expect(p).rejects.toMatchObject({ code: 'crashed' });
    expect(events).toEqual([{ type: 'exit', code: 3, expected: false }]);
    expect(sidecar.running()).toBe(false);
    expect(sidecar.master(1)).toBe(false);
    const q = sidecar.ping();
    expect(children).toHaveLength(2);
    child().reply('{"pong":true}');
    await expect(q).resolves.toBe(true);
  });

  it('reports a spawn error as a crash', async () => {
    const { sidecar, child } = setup();
    const p = sidecar.ping();
    child().emit('error', new Error('spawn EACCES'));
    await expect(p).rejects.toMatchObject({ code: 'crashed' });
  });

  it('shutdown sends quit and marks the exit as expected', async () => {
    const { sidecar, child, events } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    const done = sidecar.shutdown();
    expect(child().written).toContain('quit\n');
    child().reply('{"bye":true}');
    child().emit('exit', 0);
    await done;
    expect(events).toEqual([{ type: 'exit', code: 0, expected: true }]);
  });

  it('requests made during shutdown wait for it and go to a fresh engine, not a crash', async () => {
    const { sidecar, child, children, events } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    const done = sidecar.shutdown();
    const during = sidecar.ping();
    expect(sidecar.master(0)).toBe(false);
    child().reply('{"bye":true}');
    child().emit('exit', 0);
    await done;
    await flush();
    expect(children).toHaveLength(2);
    expect(child().written).toEqual(['ping\n']);
    child().reply('{"pong":true}');
    await expect(during).resolves.toBe(true);
    expect(events).toEqual([{ type: 'exit', code: 0, expected: true }]);
  });

  it('shutdown kills an engine that does not exit', async () => {
    jest.useFakeTimers();
    const { sidecar, child } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    const c = child();
    c.kill.mockImplementation(() => true);
    const done = sidecar.shutdown();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(c.kill).toHaveBeenCalled();
    c.emit('exit', null);
    await done;
  });

  it('dispose asks the engine to quit, closes stdin and resolves when it exits', async () => {
    const { sidecar, child } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    const c = child();
    const done = sidecar.dispose(700);
    expect(c.written).toContain('quit\n');
    expect(c.stdin.end).toHaveBeenCalled();
    c.emit('exit', 0);
    await done;
    expect(c.kill).not.toHaveBeenCalled();
  });

  it('dispose kills the engine after the bounded wait', async () => {
    jest.useFakeTimers();
    const { sidecar, child } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    const c = child();
    const done = sidecar.dispose(700);
    await jest.advanceTimersByTimeAsync(699);
    expect(c.kill).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(c.kill).toHaveBeenCalled();
    await done;
  });

  it('dispose with no engine resolves at once', async () => {
    const { sidecar } = setup();
    await expect(sidecar.dispose(700)).resolves.toBeUndefined();
  });

  it('dispose fails pending requests first so the bye is never taken as their reply', async () => {
    const logs: string[] = [];
    const children: FakeChild[] = [];
    const sidecar = new NativeAudioSidecar({
      exePath: 'x.exe',
      exists: () => true,
      log: (m) => logs.push(m),
      spawn: () => {
        const c = new FakeChild();
        children.push(c);
        return c as unknown as SidecarChild;
      },
    });
    const loading = sidecar.load(1, 'C:/k/big.flac');
    const queued = sidecar.ping();
    const c = children[0];
    const done = sidecar.dispose(700);
    await expect(loading).rejects.toMatchObject({ code: 'crashed' });
    await expect(queued).rejects.toMatchObject({ code: 'crashed' });
    expect(c.written).toEqual(['load 1 C:/k/big.flac\n', 'quit\n']);
    c.reply('{"loaded":1,"frames":5}');
    c.reply('{"bye":true}');
    c.emit('exit', 0);
    await done;
    expect(logs.filter((l) => l.includes('unexpected reply'))).toEqual([]);
  });

  it('a child that ignores kill still lets shutdown finish, and is forgotten', async () => {
    jest.useFakeTimers();
    const { sidecar, child, events } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    const c = child();
    c.kill.mockImplementation(() => true);
    let finished = false;
    const done = sidecar.shutdown().then(() => (finished = true));
    await jest.advanceTimersByTimeAsync(10_000);
    expect(c.kill).toHaveBeenCalled();
    expect(finished).toBe(true);
    await done;
    expect(sidecar.running()).toBe(false);
    expect(events[events.length - 1]).toMatchObject({ type: 'exit', expected: true });
  });

  it('a child that ignores kill still lets dispose finish', async () => {
    jest.useFakeTimers();
    const { sidecar, child } = setup();
    const p0 = sidecar.ping();
    child().reply('{"pong":true}');
    await p0;
    child().kill.mockImplementation(() => true);
    let finished = false;
    const done = sidecar.dispose(700).then(() => (finished = true));
    await jest.advanceTimersByTimeAsync(5_000);
    expect(finished).toBe(true);
    await done;
    expect(sidecar.running()).toBe(false);
  });
});
