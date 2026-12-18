import type { IpcMain, WebContents } from 'electron';
import { resolveKitPath } from './kit-protocol';
import { NativeAudioError, NativeAudioSidecar, NativeMode } from './native-audio';

/** Invoke results travel as plain objects so the renderer keeps the failure kind (Electron rewrites thrown errors). */
export type NativeResult<T> = { ok: true; value: T } | { ok: false; code: string; error: string };

async function wrap<T>(fn: () => Promise<T>): Promise<NativeResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    const code = e instanceof NativeAudioError ? e.code : 'failed';
    return { ok: false, code, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Bridges the sidecar to the renderer. Sample paths arrive as kit:// URLs and are resolved here
 * with the same root and traversal guard as the kit:// protocol: the renderer never sends raw paths.
 */
export function registerNativeAudioIpc(
  ipcMain: IpcMain,
  sidecar: NativeAudioSidecar,
  getKitsRoot: () => string,
  getTarget: () => WebContents | null,
): void {
  sidecar.onEvent((event) => {
    const target = getTarget();
    if (target && !target.isDestroyed()) target.send('native-audio:event', event);
  });

  ipcMain.handle('native-audio:available', () => sidecar.available());
  ipcMain.handle('native-audio:devices', () => wrap(() => sidecar.devices()));
  ipcMain.handle('native-audio:open', (_e, mode: NativeMode, deviceName: unknown) =>
    wrap(() => sidecar.open(mode, typeof deviceName === 'string' && deviceName ? deviceName : null)),
  );
  ipcMain.handle('native-audio:load', (_e, sampleId: number, url: unknown) =>
    wrap(() => {
      const file = typeof url === 'string' ? resolveKitPath(getKitsRoot(), url) : null;
      if (!file) return Promise.reject(new NativeAudioError('failed', 'load: sample is outside the kits folder'));
      return sidecar.load(sampleId, file);
    }),
  );
  ipcMain.handle('native-audio:unload-all', () => wrap(() => sidecar.unloadAll()));
  ipcMain.handle('native-audio:stats', () => wrap(() => sidecar.stats()));
  ipcMain.handle('native-audio:shutdown', () => wrap(() => sidecar.shutdown()));

  // Hot path: fire-and-forget, one IPC message per hit. The sidecar validates the arguments.
  // chokeGroup (optional, -1 = none) fades that group first, in the same stdin write.
  ipcMain.on('native-audio:play', (_e, id: number, gain: number, group: number, key: number, chokeGroup?: number) => {
    sidecar.play(id, gain, group, key, typeof chokeGroup === 'number' ? chokeGroup : -1);
  });
  ipcMain.on('native-audio:master', (_e, gain: number) => {
    sidecar.master(gain);
  });
}
