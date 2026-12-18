import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import * as path from 'path';
import { pathToFileURL } from 'url';
import Store from 'electron-store';
import { kitsRootFor, listKitsIn, resolveKitPath } from './kit-protocol';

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

// Dev: repo root (Forge webpack may report <root>/.webpack/main as the app path, so strip it).
const devRoot = (): string => {
  const appPath = app.getAppPath();
  return path.basename(path.dirname(appPath)) === '.webpack'
    ? path.resolve(appPath, '..', '..')
    : appPath;
};
const getKitsRoot = (): string =>
  kitsRootFor(app.isPackaged, devRoot(), app.getPath('userData'));

const createWindow = (): void => {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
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
    (_webContents, permission) => {
      return permission === 'midi' || permission === 'midiSysex';
    }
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
  protocol.handle('kit', (request) => {
    const resolved = resolveKitPath(getKitsRoot(), request.url);
    if (!resolved) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(resolved).toString());
  });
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
