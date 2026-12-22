import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import Store from 'electron-store';
import { isMidiPermission, isPermissionCheckAllowed } from './permissions';
import { clicksRootFor, handleClickRequest } from './click-sounds';
import { devRootFor, handleKitRequest, kitsRootsFor, listKits } from './kit-protocol';
import { NativeAudioSidecar, engineExePathFor } from './native-audio';
import { registerNativeAudioIpc } from './native-audio-ipc';
import { IPC } from '../shared/ipc';
import { pickLanguage } from '../shared/language';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

if (require('electron-squirrel-startup')) {
  app.quit();
}

const store = new Store();

protocol.registerSchemesAsPrivileged([
  { scheme: 'kit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'click', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const devRoot = devRootFor(app.getAppPath());
const getKitsRoots = (): string[] =>
  kitsRootsFor(app.isPackaged, devRoot, app.getPath('userData'), process.resourcesPath);
const getClicksRoot = (): string => clicksRootFor(app.isPackaged, devRoot, process.resourcesPath);

const nativeAudio = new NativeAudioSidecar({
  exePath: engineExePathFor(app.isPackaged, devRoot, process.resourcesPath),
});
let mainWindow: BrowserWindow | null = null;
registerNativeAudioIpc(ipcMain, nativeAudio, getKitsRoots, getClicksRoot, () => mainWindow?.webContents ?? null);

const createWindow = (): void => {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#08080a',
    ...(app.isPackaged ? {} : { icon: `${devRoot}/assets/icon.png` }),
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
      // Keep timers at full rate when the window is hidden or minimised: the Standard-mode metronome schedules its
      // clicks from a 25 ms timer, which Chromium would otherwise slow to once a second.
      backgroundThrottling: false,
    },
  });

  mainWindow = win;

  win.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback) => callback(isMidiPermission(permission))
  );

  win.webContents.session.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) =>
      isPermissionCheckAllowed(permission, requestingOrigin, webContents?.getURL() ?? '')
  );

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
};

ipcMain.handle(IPC.saveSettings, (_event, key: string, value: unknown) => {
  store.set(key, value);
});

ipcMain.handle(IPC.loadSettings, (_event, key: string) => {
  return store.get(key);
});

ipcMain.on(IPC.language, (event) => {
  event.returnValue = pickLanguage(store.get('language'), app.getPreferredSystemLanguages());
});

ipcMain.handle(IPC.listKits, () => listKits(getKitsRoots()));

app.on('ready', () => {
  protocol.handle('kit', (request) =>
    handleKitRequest(getKitsRoots(), request.url, (u) => net.fetch(u))
  );
  protocol.handle('click', (request) => handleClickRequest(getClicksRoot(), request.url, (u) => net.fetch(u)));
  createWindow();
});

let engineDisposed = false;
app.on('will-quit', (event) => {
  if (engineDisposed || !nativeAudio.running()) return;
  event.preventDefault();
  engineDisposed = true;
  void nativeAudio.dispose(700).finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
