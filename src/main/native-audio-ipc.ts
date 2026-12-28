import type { IpcMain, WebContents } from 'electron';
import { resolveClickPath } from './click-sounds';
import { resolveKitPath } from './kit-protocol';
import { NativeAudioError, NativeAudioSidecar } from './native-audio';
import { messageOf } from '../shared/errors';
import { IPC, NativeMode, NativeResult } from '../shared/ipc';

async function wrap<T>(fn: () => Promise<T>): Promise<NativeResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    const code = e instanceof NativeAudioError ? e.code : 'failed';
    return { ok: false, code, error: messageOf(e) };
  }
}

export function registerNativeAudioIpc(
  ipcMain: IpcMain,
  sidecar: NativeAudioSidecar,
  getKitsRoots: () => string[],
  getClicksRoot: () => string,
  getTarget: () => WebContents | null,
): void {
  sidecar.onEvent((event) => {
    const target = getTarget();
    if (target && !target.isDestroyed()) target.send(IPC.native.event, event);
  });

  ipcMain.handle(IPC.native.status, () => sidecar.status());
  ipcMain.handle(IPC.native.devices, () => wrap(() => sidecar.devices()));
  ipcMain.handle(IPC.native.open, (_e, mode: NativeMode, deviceName: unknown) =>
    wrap(() => sidecar.open(mode, typeof deviceName === 'string' && deviceName ? deviceName : null)),
  );
  ipcMain.handle(IPC.native.load, (_e, sampleId: number, url: unknown) =>
    wrap(() => {
      const file =
        typeof url === 'string' ? resolveKitPath(getKitsRoots(), url) ?? resolveClickPath(getClicksRoot(), url) : null;
      if (!file) return Promise.reject(new NativeAudioError('failed', 'load: sample is outside the kits and clicks folders'));
      return sidecar.load(sampleId, file);
    }),
  );
  ipcMain.handle(IPC.native.unloadAll, () => wrap(() => sidecar.unloadAll()));
  ipcMain.handle(IPC.native.stats, () => wrap(() => sidecar.stats()));
  ipcMain.handle(IPC.native.shutdown, () => wrap(() => sidecar.shutdown()));

  ipcMain.on(IPC.native.play, (_e, id: number, gain: number, group: number, key: number, chokeGroup?: number) => {
    sidecar.play(id, gain, group, key, typeof chokeGroup === 'number' ? chokeGroup : -1);
  });
  ipcMain.on(IPC.native.master, (_e, gain: number) => {
    sidecar.master(gain);
  });
  ipcMain.on(IPC.native.playAlong, (_e, on: unknown) => {
    sidecar.playAlong(on === true);
  });
  ipcMain.on(IPC.native.metro, (_e, bpm: number, beats: number, accentId: number, beatId: number, accentGain: number, beatGain: number) => {
    sidecar.metro(bpm, beats, accentId, beatId, accentGain, beatGain);
  });
  ipcMain.on(IPC.native.metroStop, () => {
    sidecar.metroStop();
  });
}
