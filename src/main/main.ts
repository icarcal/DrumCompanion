import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import Store from 'electron-store';
import { isPermissionCheckAllowed } from './permissions';
import { devRootFor, handleKitRequest, kitsRootFor, listKitsIn } from './kit-protocol';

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

const createWindow = (): void => {
  const mainWindow = new BrowserWindow({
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

  // Grant MIDI permissions automatically
  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === 'midi' || permission === 'midiSysex') {
        callback(true);
        return;
      }
      callback(false);
    }
  );

  mainWindow.webContents.session.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin) =>
      isPermissionCheckAllowed(permission, requestingOrigin, webContents?.getURL() ?? '')
  );

  mainWindow.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);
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
