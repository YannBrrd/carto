/**
 * MCP server in the main process: the HTTP server of the application (on when the user turns
 * on Fichier › Pilotage par IA, or for a session started by `carto --mcp`), its IPC with the
 * window, the menu commands, and the stdio relay of `carto --mcp`
 */

import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { spawn } from 'child_process';
import * as path from 'path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PreferencesStore } from '../preferencesStore';
import type { BatchOutputData } from '../batchFiles';
import { createRendererBridge } from './rendererBridge';
import { registerCartoTools } from './tools';
import { registerExportTools } from './exportTools';
import { createExportJobs } from './exportJobs';
import type { HiddenJobs } from '../hiddenJobs';
import { lastProfilePath } from '../batchMain';
import { promises as fs } from 'fs';
import { startMcpHttpServer, McpHttpServer } from './httpServer';
import { loadOrCreateEndpoint, McpEndpoint, newToken, writeEndpoint } from './endpointFile';
import { saveMcpOutput } from './outputPolicy';
import { mcpClientConfig, mcpClientConfigItems, McpConfigView } from './clientConfig';
import { MCP_EXPORT_FORMATS, McpExportFormat } from './protocol';

const PREF_ENABLED = 'mcpEnabled';
const PREF_OUTPUT_DIR = 'mcpOutputDir';
const PREF_TUNNEL = 'mcpTunnel';

const INSTRUCTIONS = `Carto est un éditeur de cartes OpenStreetMap ouvert sous les yeux de l'utilisateur.
Appelez d'abord carto_get_state. Les zones (5 au plus) délimitent la carte exportée : placez la vue
(carto_set_view), définissez les zones (carto_set_zones), choisissez un style (carto_select_style),
puis exportez (carto_export) dans le dossier des exports. Remplacer ou effacer des zones demande
une confirmation à l'utilisateur dans Carto.
Couleurs : carto_find_features puis carto_recolor pour des éléments précis ; carto_get_style,
carto_set_style et carto_save_style pour le style.
Sans toucher à la fenêtre : carto_render_territory exporte un territoire et carto_batch_export un
dossier de KML, en page A4 ou A3 avec le profil de l'export par lot ; suivez-les avec carto_export_status.`;

const endpointPath = () => path.join(app.getPath('userData'), 'mcp.json');

// Executable and arguments that start this application (the app folder in development).
// The portable Windows build runs from a temporary copy: give the portable file
const launchCommand = (): { command: string; args: string[] } => ({
  command: process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath,
  args: app.isPackaged ? [] : [app.getAppPath()],
});

export interface McpController {
  isEnabled: () => boolean;
  isTunnelEnabled: () => boolean;
  /** Tunnel access (ChatGPT on the web), after a warning when turned on */
  toggleTunnel: () => Promise<void>;
  /** Reads the preference and starts the server when it is on */
  init: () => Promise<void>;
  toggle: () => Promise<void>;
  /** Serves for this session, without changing the preference (`carto --mcp` while open) */
  serveForSession: () => Promise<void>;
  regenerateToken: () => Promise<void>;
  /** Asks for the folder the AI clients export into */
  chooseOutputDir: () => Promise<void>;
  /** The window starts loading a page: its command handlers are gone */
  windowLoading: () => void;
  stop: () => Promise<void>;
}

export function setupMcp(options: {
  getWindow: () => BrowserWindow | null;
  preferences: () => PreferencesStore;
  /** On for this session whatever the preference (started by `carto --mcp`) */
  serveForSession: boolean;
  /** The menu shows the new state */
  onChange: () => void;
  /** Hidden windows of the exports that do not use the window of the user */
  hiddenJobs: HiddenJobs;
}): McpController {
  let enabled = false;
  let tunnel = false;
  let outputDir = path.join(app.getPath('documents'), 'Carto MCP');
  let server: McpHttpServer | null = null;

  const bridge = createRendererBridge(message => {
    const window = options.getWindow();
    if (!window || window.isDestroyed()) return false;
    window.webContents.send('mcp-command', message);
    return true;
  });

  const fromMainWindow = (sender: Electron.WebContents) => options.getWindow()?.webContents === sender;
  ipcMain.on('mcp-result', (event, value: unknown) => {
    if (fromMainWindow(event.sender)) bridge.receive(value);
  });
  ipcMain.on('mcp-ready', event => {
    if (fromMainWindow(event.sender)) bridge.setReady(true);
  });
  ipcMain.handle('mcp-save-output', async (event, requested: unknown, format: unknown, data: BatchOutputData, overwrite: unknown) => {
    if (!fromMainWindow(event.sender)) return { success: false, error: 'Fenêtre non autorisée.' };
    if (typeof requested !== 'string' || !(MCP_EXPORT_FORMATS as readonly unknown[]).includes(format)) {
      return { success: false, error: 'Export invalide.' };
    }
    return saveMcpOutput(outputDir, requested, format as McpExportFormat, data, overwrite === true);
  });

  // Fichier › Configuration MCP…: the window shows the elements and copies the one chosen
  ipcMain.handle('mcp-config', async (event): Promise<McpConfigView | null> => {
    if (!fromMainWindow(event.sender)) return null;
    const { port, token } = await loadOrCreateEndpoint(endpointPath());
    const input = { ...launchCommand(), port, token, tunnel };
    return {
      items: mcpClientConfigItems(input),
      all: mcpClientConfig(input),
      notes: [
        ...(enabled ? [] : ['Les clients HTTP demandent d\'activer Fichier › Pilotage par IA (MCP) ; les autres démarrent Carto au besoin.']),
        ...(tunnel ? ['Tant que le tunnel tourne, quiconque a l\'URL du connecteur pilote Carto : arrêtez-le après usage.'] : []),
        `Les exports des assistants sont écrits dans ${outputDir}.`,
        'Le jeton donne le contrôle de Carto : ne le partagez pas.',
      ],
    };
  });

  const exportJobs = createExportJobs(options.hiddenJobs.run);
  const loadProfile = () => fs.readFile(lastProfilePath(), 'utf8').catch(() => null);

  const createServer = () => {
    const mcp = new McpServer({ name: 'carto', version: app.getVersion() }, { instructions: INSTRUCTIONS });
    registerCartoTools(mcp, { invoke: bridge.invoke, outputDir: () => outputDir });
    registerExportTools(mcp, { jobs: exportJobs, outputDir: () => outputDir, loadProfile });
    return mcp;
  };

  const start = async (endpoint?: McpEndpoint) => {
    if (server) return;
    const { port, token } = endpoint ?? await loadOrCreateEndpoint(endpointPath());
    try {
      server = await startMcpHttpServer({ port, token, createServer, isReady: bridge.isReady, tunnel: () => tunnel });
    } catch (error) {
      const inUse = (error as NodeJS.ErrnoException).code === 'EADDRINUSE';
      dialog.showErrorBox('Pilotage par IA (MCP)', inUse
        ? `Le port ${port} est déjà utilisé, peut-être par une autre fenêtre de Carto. Le pilotage par IA reste désactivé dans celle-ci.`
        : `Le serveur MCP n'a pas pu démarrer : ${String(error)}`);
      enabled = false;
      options.onChange();
    }
  };

  const stop = async () => {
    const running = server;
    server = null;
    await running?.close();
  };

  return {
    isEnabled: () => enabled,
    isTunnelEnabled: () => tunnel,

    async toggleTunnel() {
      if (!tunnel) {
        const window = options.getWindow();
        const question: Electron.MessageBoxOptions = {
          type: 'warning',
          title: 'Accès par tunnel',
          message: 'Autoriser l\'accès à Carto par un tunnel ?',
          detail: 'ChatGPT sur le web ne peut joindre Carto que par une adresse publique : un tunnel (cloudflared, ngrok) expose Carto sur Internet, et quiconque connaît l\'URL avec le jeton peut le piloter et écrire dans le dossier des exports. À réserver aux essais ; arrêtez le tunnel après usage et régénérez le jeton en cas de doute.',
          buttons: ['Autoriser', 'Annuler'],
          defaultId: 1,
          cancelId: 1,
        };
        const { response } = window ? await dialog.showMessageBox(window, question) : await dialog.showMessageBox(question);
        if (response !== 0) return;
      }
      tunnel = !tunnel;
      await options.preferences().set(PREF_TUNNEL, tunnel);
      options.onChange();
    },

    async init() {
      const prefs = options.preferences();
      const savedDir = await prefs.get(PREF_OUTPUT_DIR);
      if (typeof savedDir === 'string' && path.isAbsolute(savedDir)) outputDir = savedDir;
      enabled = options.serveForSession || (await prefs.get(PREF_ENABLED)) === true;
      tunnel = (await prefs.get(PREF_TUNNEL)) === true;
      options.onChange();
      if (enabled) await start();
    },

    async toggle() {
      enabled = !enabled;
      await options.preferences().set(PREF_ENABLED, enabled);
      options.onChange();
      if (enabled) await start();
      else await stop();
    },

    async serveForSession() {
      if (enabled) return;
      enabled = true;
      options.onChange();
      await start();
    },

    async regenerateToken() {
      const window = options.getWindow();
      const question: Electron.MessageBoxOptions = {
        type: 'question',
        title: 'Régénérer le jeton MCP',
        message: 'Créer un nouveau jeton d\'accès ?',
        detail: 'Les clients HTTP configurés avec l\'ancien jeton ne pourront plus piloter Carto. Les clients stdio (carto --mcp) ne sont pas concernés.',
        buttons: ['Régénérer', 'Annuler'],
        defaultId: 1,
        cancelId: 1,
      };
      const { response } = window ? await dialog.showMessageBox(window, question) : await dialog.showMessageBox(question);
      if (response !== 0) return;
      const current = await loadOrCreateEndpoint(endpointPath());
      const endpoint = { ...current, token: newToken() };
      await writeEndpoint(endpointPath(), endpoint);
      if (server) {
        await stop();
        await start(endpoint);
      }
    },

    async chooseOutputDir() {
      const window = options.getWindow();
      const dialogOptions: Electron.OpenDialogOptions = {
        title: 'Dossier des exports des assistants IA',
        defaultPath: outputDir,
        properties: ['openDirectory', 'createDirectory'],
      };
      const result = window ? await dialog.showOpenDialog(window, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
      const chosen = result.canceled ? undefined : result.filePaths[0];
      if (!chosen) return;
      outputDir = chosen;
      await options.preferences().set(PREF_OUTPUT_DIR, chosen);
    },

    windowLoading: () => bridge.setReady(false),
    stop,
  };
}

/**
 * `carto --mcp`: the relay runs in Node mode (stdioRelay.ts), the only one that reads stdin
 * on Windows, with the stdio of this process. Settles with its exit code
 */
export function runMcpRelay(): Promise<number> {
  app.dock?.hide();
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  const child = spawn(process.execPath, [path.join(__dirname, 'stdioRelay.js')], { stdio: 'inherit', env, windowsHide: true });
  return new Promise(resolve => {
    child.on('exit', code => resolve(code ?? 2));
    child.on('error', error => {
      process.stderr.write(`[carto mcp] Erreur : ${String(error)}\n`);
      resolve(2);
    });
  });
}
