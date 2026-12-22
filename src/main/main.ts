import { app, BrowserWindow, ipcMain, session, nativeImage, Menu, dialog, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import * as path from 'path';
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import { CONTENT_SECURITY_POLICY } from './contentSecurityPolicy';
import { confirmLosingZones } from './closeGuard';
import { appUserAgent, withUserAgent, IDENTIFIED_API_URLS } from './apiUserAgent';
import { isExternalWebUrl } from './externalLinks';
import { navigationAction } from './navigation';
import { writeErrorMessage } from './fileErrors';
import { writeCompanionFile } from './companionFile';
import { decodeDataUrl } from './dataUrl';
import { readOsmFile, readKmlFile } from './osmFile';
import { buildMenuTemplate } from './appMenu';
import { releaseNotesText } from './releaseNotes';
import { INITIAL_MENU_STATE, MenuState, parseMenuState } from './menuActions';
import { createPreferencesStore, PreferencesStore } from './preferencesStore';
import { createCommuneStore, CommuneStore } from './communeStore';
import { parseCliArgs } from './cliArgs';
import { electronHiddenJobs, registerBatchHandlers, runCliCommand } from './batchMain';
import { setupMcp, runMcpRelay, McpController } from './mcp/mcpMain';

// `carto --batch ...` exports a batch of territories instead of opening the application
const cliCommand = parseCliArgs(process.argv);

let mainWindow: BrowserWindow | null = null;

// Auto-updater configuration
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = true;

function setupAutoUpdater() {
  // Check for updates (only in production)
  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(() => {
      // Silently ignore update check errors
    });
  }

  autoUpdater.on('update-available', (info) => {
    mainWindow?.webContents.send('update-available', {
      version: info.version,
      releaseDate: info.releaseDate,
      releaseNotes: releaseNotesText(info.releaseNotes),
    });
  });

  autoUpdater.on('update-not-available', () => {
    mainWindow?.webContents.send('update-not-available');
  });

  autoUpdater.on('download-progress', (progress) => {
    mainWindow?.webContents.send('update-download-progress', {
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    mainWindow?.webContents.send('update-downloaded', {
      version: info.version
    });
  });

  autoUpdater.on('error', (error) => {
    // A failed installation leaves the window open: closing it must ask again
    closeConfirmed = false;
    mainWindow?.webContents.send('update-error', error.message);
  });
}

// Get the correct icon path for the current platform
function getIconPath(): string {
  const iconDir = path.join(__dirname, '../../src/icon');

  if (process.platform === 'win32') {
    const icoPath = path.join(iconDir, 'icon.ico');
    if (fs.existsSync(icoPath)) {
      return icoPath;
    }
  }

  return path.join(iconDir, 'icon.png');
}

// Mitigate GPU process crashes on some Windows setups
app.disableHardwareAcceleration();

// Content Security Policy, and the User-Agent Overpass and Nominatim require
function configureSession() {
  // Set Content Security Policy
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [CONTENT_SECURITY_POLICY]
      }
    });
  });

  // Identify the app to Overpass and Nominatim: the renderer cannot set the User-Agent
  const userAgent = appUserAgent(app.getVersion());
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: IDENTIFIED_API_URLS }, (details, callback) => {
    callback({ requestHeaders: withUserAgent(details.requestHeaders, userAgent) });
  });
}

const webPreferences = (): Electron.WebPreferences => ({
  nodeIntegration: false,
  contextIsolation: true,
  preload: path.join(__dirname, 'preload.js'),
});

// Hidden window of the command line: the renderer runs the batch job (mode=batch-cli)
function openBatchWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    width: 1400,
    height: 900,
    webPreferences: { ...webPreferences(), backgroundThrottling: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.loadFile(path.join(__dirname, '../renderer/index.html'), { query: { mode: 'batch-cli' } });
  return window;
}

// The update restart asks before it starts the installer: the window then closes without asking again
let closeConfirmed = false;

const mayLoseZones = (): boolean =>
  confirmLosingZones(mainWindow !== null && menuState.hasZones, question => dialog.showMessageBoxSync(mainWindow!, question));

function createWindow() {
  configureSession();

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    icon: getIconPath(),
    webPreferences: webPreferences(),
    title: 'Carto - Interactive Map Editor',
  });

  // Links opening a new window (target="_blank") go to the system browser, never to an app window
  const contents = mainWindow.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (isExternalWebUrl(url)) {
      shell.openExternal(url).catch(error => console.error('Error opening link:', error));
    }
    return { action: 'deny' };
  });

  // A link without target (the map attributions) would replace the app and lose the zones:
  // the app page stays, web pages open in the system browser, anything else is blocked.
  // The app URL is the one the window loaded, normalized like the target (Windows paths, spaces).
  contents.on('will-navigate', (event) => {
    const action = navigationAction(event.url, contents.getURL());
    if (action === 'allow') {
      return;
    }
    event.preventDefault();
    if (action === 'open-externally') {
      shell.openExternal(event.url).catch(error => console.error('Error opening link:', error));
    }
  });

  // A page that loads has not registered its MCP command handlers yet
  contents.on('did-start-loading', () => mcp?.windowLoading());

  // Load the index.html
  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  // Open DevTools in development only
  if (!app.isPackaged) {
    mainWindow.webContents.openDevTools();
  }

  mainWindow.on('close', (event) => {
    if (!closeConfirmed && !mayLoseZones()) event.preventDefault();
  });

  mainWindow.on('closed', () => {
    closeConfirmed = false;
    mainWindow = null;
    // On macOS the application goes on without a window: the AI clients must not count on it
    mcp?.windowLoading();
  });
}

// macOS only installs updates of signed applications, and Carto is not signed: its page opens instead
async function downloadUpdate(): Promise<{ openedInBrowser: boolean }> {
  if (process.platform === 'darwin') {
    await shell.openExternal('https://github.com/YannBrrd/carto/releases/latest');
    return { openedInBrowser: true };
  }
  await autoUpdater.downloadUpdate();
  return { openedInBrowser: false };
}

async function checkForUpdatesFromMenu() {
  if (!app.isPackaged) {
    dialog.showMessageBox(mainWindow!, {
      type: 'info',
      title: 'Mises à jour',
      message: 'Mode développement',
      detail: 'La vérification des mises à jour est désactivée en mode développement.',
      buttons: ['OK']
    });
    return;
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    if (result?.updateInfo?.version && result.updateInfo.version !== app.getVersion()) {
      const response = await dialog.showMessageBox(mainWindow!, {
        type: 'info',
        title: 'Mise à jour disponible',
        message: `Version ${result.updateInfo.version} disponible`,
        detail: `Une nouvelle version de Carto est disponible.\n\nVersion actuelle: ${app.getVersion()}\nNouvelle version: ${result.updateInfo.version}\n\nVoulez-vous télécharger la mise à jour ?`,
        buttons: ['Télécharger', 'Plus tard'],
        defaultId: 0
      });
      if (response.response === 0) {
        await downloadUpdate();
      }
    } else {
      dialog.showMessageBox(mainWindow!, {
        type: 'info',
        title: 'Mises à jour',
        message: 'Aucune mise à jour disponible',
        detail: `Vous utilisez la dernière version de Carto (${app.getVersion()}).`,
        buttons: ['OK']
      });
    }
  } catch (error) {
    dialog.showMessageBox(mainWindow!, {
      type: 'error',
      title: 'Erreur',
      message: 'La mise à jour a échoué',
      detail: `Une erreur s'est produite lors de la vérification ou du téléchargement.\n\n${String(error)}`,
      buttons: ['OK']
    });
  }
}

function showAbout() {
  const iconPath = getIconPath();
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;
  dialog.showMessageBox(mainWindow!, {
    type: 'info',
    title: 'À propos de Carto',
    message: 'Carto',
    detail: `Version: ${app.getVersion()}\n\nÉditeur de cartes interactif avec données OpenStreetMap et export SVG/PNG/PDF.\n\nLicence: GPL-3.0\n\n© 2024-2026 Yann Barraud`,
    icon: icon,
    buttons: ['OK']
  });
}

let helpWindow: BrowserWindow | null = null;

const HELP_PAGE = path.join(__dirname, '../../src/help/aide.html');

// The help page, shipped with the application: offline and always that of the installed version.
// section: id of the part to show (nouveautes)
function openHelp(section?: string) {
  const target = section ? { hash: section } : undefined;
  if (helpWindow) {
    if (target) helpWindow.loadFile(HELP_PAGE, target);
    helpWindow.focus();
    return;
  }
  helpWindow = new BrowserWindow({
    width: 900,
    height: 800,
    icon: getIconPath(),
    title: 'Aide de Carto',
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  helpWindow.setMenu(null);
  // Links of the help: web pages in the system browser, nothing replaces the help page
  const openExternally = (url: string) => {
    if (isExternalWebUrl(url)) shell.openExternal(url).catch(error => console.error('Error opening link:', error));
  };
  helpWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });
  helpWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
    openExternally(event.url);
  });
  helpWindow.loadFile(HELP_PAGE, target);
  helpWindow.on('closed', () => {
    helpWindow = null;
  });
}

let menuState: MenuState = INITIAL_MENU_STATE;

function createMenu() {
  const template = buildMenuTemplate(menuState, {
    isPackaged: app.isPackaged,
    platform: process.platform,
    send: (action) => mainWindow?.webContents.send('menu-action', action),
    mcp: {
      enabled: mcp?.isEnabled() ?? false,
      toggle: () => { mcp?.toggle(); },
      tunnel: mcp?.isTunnelEnabled() ?? false,
      toggleTunnel: () => { mcp?.toggleTunnel(); },
      regenerateToken: () => { mcp?.regenerateToken(); },
      chooseOutputDir: () => { mcp?.chooseOutputDir(); },
    },
    openHelp,
    checkForUpdates: () => { checkForUpdatesFromMenu(); },
    showAbout,
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// The renderer says what can be done: the menu greys out the rest
ipcMain.on('menu-state', (_event, value: unknown) => {
  const part = parseMenuState(value);
  if (!part) return;
  const state = { ...menuState, ...part };
  if (JSON.stringify(state) === JSON.stringify(menuState)) return;
  menuState = state;
  createMenu();
});

registerBatchHandlers(() => mainWindow);

// Map data of the communes downloaded for the editor
let communeStore: CommuneStore | undefined;
const communes = (): CommuneStore => (communeStore ??= createCommuneStore(path.join(app.getPath('userData'), 'communes')));
ipcMain.handle('communes-list', () => communes().list());
ipcMain.handle('communes-save', (_event, info: unknown, json: string) => communes().save(info, json));
ipcMain.handle('communes-read', (_event, id: string) => communes().read(id));
ipcMain.handle('communes-remove', (_event, id: string) => communes().remove(id));
// Batches of the command line and exports of AI clients, in hidden windows
const hiddenJobs = electronHiddenJobs(openBatchWindow);

// Control by AI clients (MCP): the server of the application, in the window mode only
let mcp: McpController | null = null;

app.on('ready', () => {
  if (cliCommand.mode === 'mcp') {
    runMcpRelay().then(code => app.exit(code));
    return;
  }
  if (cliCommand.mode !== 'gui') {
    configureSession();
    runCliCommand(cliCommand, hiddenJobs).catch(error => {
      process.stderr.write(`Erreur : ${String(error)}\n`);
      app.exit(2);
    });
    return;
  }
  // The first window of the application holds the lock. Started by `carto --mcp` while it is
  // open, this instance hands over to it, which serves the AI clients; any other start still
  // opens a window, as before
  const firstInstance = app.requestSingleInstanceLock({ mcpServe: cliCommand.mcpServe === true });
  if (!firstInstance && cliCommand.mcpServe) {
    app.quit();
    return;
  }
  app.on('second-instance', (_event, _argv, _cwd, data) => {
    if ((data as { mcpServe?: boolean } | null)?.mcpServe !== true || !mcp) return;
    mcp.serveForSession().catch(error => console.error('MCP server:', error));
    // Turned off by the user: the refused assistant must not bring Carto up
    if (!mcp.isEnabled()) return;
    if (!mainWindow) createWindow();
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  mcp = setupMcp({
    getWindow: () => mainWindow,
    preferences,
    serveForSession: cliCommand.mcpServe === true,
    onChange: createMenu,
    hiddenJobs,
  });
  createWindow();
  createMenu();
  setupAutoUpdater();
  mcp.init().catch(error => console.error('MCP server:', error));
});

app.on('will-quit', () => {
  mcp?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null && cliCommand.mode === 'gui') {
    createWindow();
  }
});

// Helper function for saving files with dialog
interface SaveFileOptions {
  filename: string;
  filterName: string;
  extensions: string[];
  dataUrlPrefix: RegExp;
  isText?: boolean;
}

async function saveFileWithDialog(
  data: string,
  options: SaveFileOptions
): Promise<{ success: boolean; path?: string; error?: string }> {
  // Nothing to save when the renderer could not encode the image: no dialog, no empty file
  const bytes = options.isText ? null : decodeDataUrl(data, options.dataUrlPrefix);
  if (!options.isText && !bytes) {
    return { success: false, error: 'L\'image n\'a pas pu être générée (trop grande ?). Réduisez la zone ou le zoom.' };
  }

  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: options.filename,
    filters: [
      { name: options.filterName, extensions: options.extensions },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (!result.canceled && result.filePath) {
    try {
      if (bytes) {
        await fsPromises.writeFile(result.filePath, bytes);
      } else {
        await fsPromises.writeFile(result.filePath, data, 'utf-8');
      }
      return { success: true, path: result.filePath };
    } catch (error) {
      return { success: false, error: writeErrorMessage(error, result.filePath) };
    }
  }

  return { success: false };
}

// IPC handlers for file operations
ipcMain.handle('save-svg', async (_event, svgContent: string, filename: string) => {
  return saveFileWithDialog(svgContent, {
    filename,
    filterName: 'SVG Files',
    extensions: ['svg'],
    dataUrlPrefix: /^$/,
    isText: true
  });
});

ipcMain.handle('save-kml', async (_event, kmlContent: string, filename: string) => {
  if (typeof kmlContent !== 'string') return { success: false, error: 'Contenu KML invalide.' };
  return saveFileWithDialog(kmlContent, {
    filename,
    filterName: 'KML Files',
    extensions: ['kml'],
    dataUrlPrefix: /^$/,
    isText: true
  });
});

// The zones as KML beside an exported map, named after it; an existing file is replaced only on confirmation
ipcMain.handle('save-kml-beside', async (_event, kmlContent: string, mapPath: string) => {
  if (typeof kmlContent !== 'string' || typeof mapPath !== 'string' || !mapPath) {
    return { success: false, error: 'Contenu KML invalide.' };
  }
  return writeCompanionFile(mapPath, '.kml', kmlContent, {
    exists: (filePath) => fsPromises.access(filePath).then(() => true, () => false),
    confirmReplace: async (filePath) => {
      const { response } = await dialog.showMessageBox(mainWindow!, {
        type: 'question',
        title: 'Fichier KML existant',
        message: `Le fichier "${path.basename(filePath)}" existe déjà.`,
        detail: `Remplacer ${filePath} par le KML des zones ?`,
        buttons: ['Remplacer', 'Conserver'],
        defaultId: 1,
        cancelId: 1,
      });
      return response === 0;
    },
    write: (filePath, content) => fsPromises.writeFile(filePath, content, 'utf-8'),
  });
});

ipcMain.handle('save-png', async (_event, pngDataUrl: string, filename: string) => {
  return saveFileWithDialog(pngDataUrl, {
    filename,
    filterName: 'PNG Files',
    extensions: ['png'],
    dataUrlPrefix: /^data:image\/png;base64,/
  });
});

ipcMain.handle('save-jpeg', async (_event, jpegDataUrl: string, filename: string) => {
  return saveFileWithDialog(jpegDataUrl, {
    filename,
    filterName: 'JPEG Files',
    extensions: ['jpg', 'jpeg'],
    dataUrlPrefix: /^data:image\/jpeg;base64,/
  });
});

// Optimized PDF save using ArrayBuffer instead of data URL (Fix 5: more efficient IPC)
ipcMain.handle('save-pdf-buffer', async (_event, buffer: ArrayBuffer, filename: string) => {
  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: filename,
    filters: [
      { name: 'PDF Files', extensions: ['pdf'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (!result.canceled && result.filePath) {
    try {
      await fsPromises.writeFile(result.filePath, Buffer.from(buffer));
      return { success: true, path: result.filePath };
    } catch (error) {
      return { success: false, error: writeErrorMessage(error, result.filePath) };
    }
  }

  return { success: false };
});

// Open file with system default application
ipcMain.handle('open-file', async (_event, filePath: string) => {
  try {
    await shell.openPath(filePath);
    return { success: true };
  } catch (error) {
    return { success: false, error: String(error) };
  }
});

// Open and read OSM XML file for offline mode
ipcMain.handle('open-osm-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: 'Ouvrir un fichier OSM',
    filters: [
      { name: 'Fichiers OSM', extensions: ['osm', 'xml'] },
      { name: 'Tous les fichiers', extensions: ['*'] }
    ],
    properties: ['openFile']
  });

  if (!result.canceled && result.filePaths.length > 0) {
    return readOsmFile(result.filePaths[0]);
  }

  return { success: false };
});

ipcMain.handle('open-kml-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    title: 'Ouvrir un fichier KML',
    filters: [{ name: 'Fichiers KML', extensions: ['kml'] }],
    properties: ['openFile']
  });
  if (result.canceled || result.filePaths.length === 0) return { success: false };
  return readKmlFile(result.filePaths[0]);
});

// The file loaded last time, read again at startup without a dialog
ipcMain.handle('read-osm-file', async (_event, filePath: string) => readOsmFile(filePath));

// Auto-update IPC handlers
ipcMain.handle('check-for-updates', async () => {
  if (!app.isPackaged) {
    return { available: false, message: 'Updates disabled in development' };
  }
  try {
    const result = await autoUpdater.checkForUpdates();
    return { available: !!result?.updateInfo, version: result?.updateInfo?.version };
  } catch (error) {
    return { available: false, error: String(error) };
  }
});

ipcMain.handle('download-update', async () => {
  try {
    return { success: true, ...await downloadUpdate() };
  } catch (error) {
    console.error('Download update error:', error);
    mainWindow?.webContents.send('update-error', String(error));
    return { success: false, error: String(error) };
  }
});

ipcMain.handle('install-update', () => {
  if (!mayLoseZones()) return;
  closeConfirmed = true;
  autoUpdater.quitAndInstall(false, true);
});

ipcMain.handle('get-app-version', () => {
  return app.getVersion();
});

// Preferences: read once, kept in memory, written one change after the other (preferencesStore.ts)
let preferencesStore: PreferencesStore | null = null;
const preferences = (): PreferencesStore =>
  preferencesStore ??= createPreferencesStore(path.join(app.getPath('userData'), 'preferences.json'));

ipcMain.handle('get-preference', async (_event, key: string) => preferences().get(key));

ipcMain.handle('set-preference', async (_event, key: string, value: unknown) => {
  await preferences().set(key, value);
  return { success: true };
});

ipcMain.handle('get-all-preferences', async () => preferences().all());
