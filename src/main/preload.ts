import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  saveSettings: (key: string, value: unknown) =>
    ipcRenderer.invoke('save-settings', key, value),
  loadSettings: (key: string) =>
    ipcRenderer.invoke('load-settings', key),
  listKits: () => ipcRenderer.invoke('list-kits'),
});
