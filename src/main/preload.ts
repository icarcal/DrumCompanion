import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  saveSettings: (key: string, value: unknown) =>
    ipcRenderer.invoke('save-settings', key, value),
  loadSettings: (key: string) =>
    ipcRenderer.invoke('load-settings', key),
  listKits: () => ipcRenderer.invoke('list-kits'),
});

// Native low-latency audio engine. Invokes resolve to { ok, value } | { ok: false, code, error };
// play/choke/master are fire-and-forget (the hot path).
contextBridge.exposeInMainWorld('nativeAudio', {
  available: () => ipcRenderer.invoke('native-audio:available'),
  devices: () => ipcRenderer.invoke('native-audio:devices'),
  open: (mode: string, deviceName: string | null) => ipcRenderer.invoke('native-audio:open', mode, deviceName),
  load: (sampleId: number, url: string) => ipcRenderer.invoke('native-audio:load', sampleId, url),
  unloadAll: () => ipcRenderer.invoke('native-audio:unload-all'),
  stats: () => ipcRenderer.invoke('native-audio:stats'),
  shutdown: () => ipcRenderer.invoke('native-audio:shutdown'),
  play: (sampleId: number, gain: number, group: number, voiceKey: number) =>
    ipcRenderer.send('native-audio:play', sampleId, gain, group, voiceKey),
  choke: (group: number, fadeMs: number) => ipcRenderer.send('native-audio:choke', group, fadeMs),
  master: (gain: number) => ipcRenderer.send('native-audio:master', gain),
  onEvent: (cb: (event: unknown) => void) => {
    const listener = (_e: Electron.IpcRendererEvent, event: unknown) => cb(event);
    ipcRenderer.on('native-audio:event', listener);
    return () => ipcRenderer.removeListener('native-audio:event', listener);
  },
});
