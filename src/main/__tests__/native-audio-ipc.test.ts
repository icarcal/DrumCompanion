/** @jest-environment node */
import * as path from 'path';
import type { IpcMain, WebContents } from 'electron';
import { registerNativeAudioIpc } from '../native-audio-ipc';
import { NativeAudioError, NativeAudioSidecar } from '../native-audio';
import type { NativeEvent } from '../../shared/ipc';

function setup() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const ipcMain = {
    handle: jest.fn((ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn)),
    on: jest.fn((ch: string, fn: (...args: unknown[]) => void) => listeners.set(ch, fn)),
  } as unknown as IpcMain;
  let emit: (e: NativeEvent) => void = () => {};
  const sidecar = {
    status: jest.fn(() => 'ready'),
    devices: jest.fn(async () => [{ index: 0, name: 'A', isDefault: true }]),
    open: jest.fn(async () => ({ mode: 'shared', device: 'A', periodFrames: 480, periods: 2, sampleRate: 48000, bufferMs: 20 })),
    load: jest.fn(async () => 100),
    unloadAll: jest.fn(async () => 0),
    stats: jest.fn(async () => ({})),
    shutdown: jest.fn(async () => {}),
    play: jest.fn(() => true),
    master: jest.fn(() => true),
    playAlong: jest.fn(() => true),
    metro: jest.fn(() => true),
    metroStop: jest.fn(() => true),
    onEvent: jest.fn((cb: (e: NativeEvent) => void) => {
      emit = cb;
      return () => {};
    }),
  };
  const target = { send: jest.fn(), isDestroyed: jest.fn(() => false) };
  let current: typeof target | null = target;
  const root = path.resolve('/kits-root');
  const clicksRoot = path.resolve('/clicks-root');
  registerNativeAudioIpc(
    ipcMain,
    sidecar as unknown as NativeAudioSidecar,
    () => [root],
    () => clicksRoot,
    () => current as unknown as WebContents,
  );
  const invoke = (ch: string, ...args: unknown[]) => handlers.get(ch)!({}, ...args);
  const send = (ch: string, ...args: unknown[]) => listeners.get(ch)!({}, ...args);
  return { sidecar, target, invoke, send, emit: (e: NativeEvent) => emit(e), root, clearTarget: (): void => {
    current = null;
  } };
}

describe('registerNativeAudioIpc', () => {
  it('resolves kit:// sample URLs inside the kits folder', async () => {
    const { sidecar, invoke, root } = setup();
    await expect(invoke('native-audio:load', 3, 'kit://kit-a/sub%20dir/k.wav')).resolves.toEqual({ ok: true, value: 100 });
    expect(sidecar.load).toHaveBeenCalledWith(3, path.join(root, 'kit-a', 'sub dir', 'k.wav'));
  });

  it('resolves click:// sounds inside the clicks folder', async () => {
    const { sidecar, invoke } = setup();
    await expect(invoke('native-audio:load', 16383, 'click://beep.wav')).resolves.toEqual({ ok: true, value: 100 });
    expect(sidecar.load).toHaveBeenCalledWith(16383, path.join(path.resolve('/clicks-root'), 'beep.wav'));
  });

  it('refuses traversal, raw paths and non-strings without touching the engine', async () => {
    const { sidecar, invoke } = setup();
    for (const url of ['kit://kit-a/../../secret.wav', 'kit://kit-a/%2e%2e/%2e%2e/x.wav', 'C:/Windows/win.ini', 'file:///C:/x.wav', 'click://../x.wav', 42]) {
      await expect(invoke('native-audio:load', 0, url)).resolves.toMatchObject({ ok: false, code: 'failed' });
    }
    expect(sidecar.load).not.toHaveBeenCalled();
  });

  it('wraps results and keeps the failure code', async () => {
    const { sidecar, invoke } = setup();
    await expect(invoke('native-audio:devices')).resolves.toEqual({ ok: true, value: [{ index: 0, name: 'A', isDefault: true }] });
    sidecar.open.mockRejectedValueOnce(new NativeAudioError('missing', 'not built'));
    await expect(invoke('native-audio:open', 'shared', null)).resolves.toEqual({ ok: false, code: 'missing', error: 'not built' });
    sidecar.open.mockRejectedValueOnce(new NativeAudioError('timeout', 'slow'));
    await expect(invoke('native-audio:open', 'exclusive', 'A')).resolves.toEqual({ ok: false, code: 'timeout', error: 'slow' });
    sidecar.unloadAll.mockRejectedValueOnce(new Error('odd'));
    await expect(invoke('native-audio:unload-all')).resolves.toEqual({ ok: false, code: 'failed', error: 'odd' });
    expect(await invoke('native-audio:status')).toBe('ready');
  });

  it('passes the device name, or null for empty', async () => {
    const { sidecar, invoke } = setup();
    await invoke('native-audio:open', 'exclusive', 'A');
    expect(sidecar.open).toHaveBeenLastCalledWith('exclusive', 'A');
    await invoke('native-audio:open', 'shared', '');
    expect(sidecar.open).toHaveBeenLastCalledWith('shared', null);
  });

  it('forwards engine events to the window while it exists', () => {
    const { target, emit, clearTarget } = setup();
    emit({ type: 'stopped' });
    expect(target.send).toHaveBeenCalledWith('native-audio:event', { type: 'stopped' });
    target.isDestroyed.mockReturnValue(true);
    emit({ type: 'started' });
    clearTarget();
    emit({ type: 'rerouted' });
    expect(target.send).toHaveBeenCalledTimes(1);
  });

  it('hot path: one play message carries the choke group', () => {
    const { sidecar, send } = setup();
    send('native-audio:play', 1, 0, -1, 2, 3);
    expect(sidecar.play).toHaveBeenCalledWith(1, 0, -1, 2, 3);
    send('native-audio:play', 1, 0, -1, 2);
    expect(sidecar.play).toHaveBeenLastCalledWith(1, 0, -1, 2, -1);
    send('native-audio:master', 0);
    expect(sidecar.master).toHaveBeenCalledWith(0);
    send('native-audio:play-along', true);
    expect(sidecar.playAlong).toHaveBeenLastCalledWith(true);
    send('native-audio:play-along', 'yes');
    expect(sidecar.playAlong).toHaveBeenLastCalledWith(false);
  });

  it('forwards metronome start and stop to the engine', () => {
    const { sidecar, send } = setup();
    send('native-audio:metro', 120, 4, 16376, 16377, 0.8, 0.5);
    expect(sidecar.metro).toHaveBeenCalledWith(120, 4, 16376, 16377, 0.8, 0.5);
    send('native-audio:metro-stop');
    expect(sidecar.metroStop).toHaveBeenCalledTimes(1);
  });
});
