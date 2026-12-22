import type { IpcMain } from 'electron';
import { IPC } from '../shared/ipc';

// While the metronome plays, a hidden or minimised window keeps its timers at full speed, so the Standard-mode click
// stays steady. The rest of the time Chromium may slow it down, which also pauses the 3D view's redraws.
export function registerKeepTimeIpc(ipcMain: Pick<IpcMain, 'on'>): void {
  ipcMain.on(IPC.keepTime, (event, on: unknown) => {
    event.sender.setBackgroundThrottling(on !== true);
  });
}
