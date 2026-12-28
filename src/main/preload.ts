import { contextBridge, ipcRenderer } from 'electron';
import { ElectronApi, IPC, NativeEvent, NativeIpcApi } from '../shared/ipc';

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  language: ipcRenderer.sendSync(IPC.language),
  saveSettings: (key, value) => ipcRenderer.invoke(IPC.saveSettings, key, value),
  loadSettings: (key) => ipcRenderer.invoke(IPC.loadSettings, key),
  listKits: () => ipcRenderer.invoke(IPC.listKits),
  keepTime: (on) => ipcRenderer.send(IPC.keepTime, on === true),
} satisfies ElectronApi);

contextBridge.exposeInMainWorld('nativeAudio', {
  status: () => ipcRenderer.invoke(IPC.native.status),
  devices: () => ipcRenderer.invoke(IPC.native.devices),
  open: (mode, deviceName) => ipcRenderer.invoke(IPC.native.open, mode, deviceName),
  load: (sampleId, url) => ipcRenderer.invoke(IPC.native.load, sampleId, url),
  unloadAll: () => ipcRenderer.invoke(IPC.native.unloadAll),
  stats: () => ipcRenderer.invoke(IPC.native.stats),
  shutdown: () => ipcRenderer.invoke(IPC.native.shutdown),
  play: (sampleId, gain, group, voiceKey, chokeGroup) =>
    ipcRenderer.send(IPC.native.play, sampleId, gain, group, voiceKey, chokeGroup),
  master: (gain) => ipcRenderer.send(IPC.native.master, gain),
  playAlong: (on) => ipcRenderer.send(IPC.native.playAlong, on),
  metro: (bpm, beats, accentId, beatId, accentGain, beatGain) =>
    ipcRenderer.send(IPC.native.metro, bpm, beats, accentId, beatId, accentGain, beatGain),
  metroStop: () => ipcRenderer.send(IPC.native.metroStop),
  onEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, event: NativeEvent) => cb(event);
    ipcRenderer.on(IPC.native.event, listener);
    return () => ipcRenderer.removeListener(IPC.native.event, listener);
  },
} satisfies NativeIpcApi);
