import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import Store from 'electron-store';
import { isPermissionCheckAllowed } from './permissions';
import { devRootFor, handleKitRequest, kitsRootFor, listKitsIn } from './kit-protocol';
import { NativeAudioSidecar, engineExePathFor } from './native-audio';
import { registerNativeAudioIpc } from './native-audio-ipc';

declare const MAIN_WINDOW_WEBPACK_ENTRY: string;
declare const MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY: string;

if (require('electron-squirrel-startup')) {
  app.quit();
}

const store = new Store();

// Must run before app 'ready'.
protocol.registerSchemesAsPrivileged([
  { scheme: 'kit', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

const getKitsRoot = (): string =>
  kitsRootFor(app.isPackaged, devRootFor(app.getAppPath()), app.getPath('userData'));

// Native low-latency audio sidecar: spawned on first use, killed on quit.
const nativeAudio = new NativeAudioSidecar({
  exePath: engineExePathFor(app.isPackaged, devRootFor(app.getAppPath()), process.resourcesPath),
});
let mainWindow: BrowserWindow | null = null;
registerNativeAudioIpc(ipcMain, nativeAudio, getKitsRoot, () => mainWindow?.webContents ?? null);

const createWindow = (): void => {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    // Packaged builds take the icon from the executable; dev runs need it set here.
    ...(app.isPackaged ? {} : { icon: `${devRootFor(app.getAppPath())}/assets/icon.png` }),
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow = win;

  // Grant MIDI permissions automatically
  win.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === 'midi' || permission === 'midiSysex') {
        callback(true);
        return;
      }
      callback(false);
    }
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

// Settings IPC handlers
ipcMain.handle('save-settings', (_event, key: string, value: unknown) => {
  store.set(key, value);
});

ipcMain.handle('load-settings', (_event, key: string) => {
  return store.get(key);
});

ipcMain.handle('list-kits', () => listKitsIn(getKitsRoot()));

app.on('ready', () => {
  protocol.handle('kit', (request) =>
    handleKitRequest(getKitsRoot(), request.url, (u) => net.fetch(u))
  );
  createWindow();
});

// Give the engine up to 700 ms to release the device and exit, then kill it; never orphan it.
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
