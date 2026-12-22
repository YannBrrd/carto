import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'events';

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (...args: any[]) => any>(),
  windows: [] as any[],
  app: null as any,
  updater: null as any,
  askToClose: null as any,
  windowLoading: null as any,
  controlOn: true,
}));

vi.mock('electron', async () => {
  const { EventEmitter: Emitter } = await import('events');
  const register = (name: string, handler: (...args: any[]) => any) => { electron.handlers.set(name, handler); };
  class BrowserWindow extends Emitter {
    webContents = Object.assign(new Emitter(), { send: () => {}, setWindowOpenHandler: () => {}, openDevTools: () => {}, getURL: () => '' });
    isMinimized() { return false; }
    focus() {}
    constructor() { super(); electron.windows.push(this); }
    loadFile() {}
  }
  electron.app = Object.assign(new Emitter(), {
    isPackaged: false, getVersion: () => '0', getPath: () => '/tmp', requestSingleInstanceLock: () => true, quit: () => {}, disableHardwareAcceleration: () => {},
  });
  electron.askToClose = vi.fn(() => 1);
  return {
    app: electron.app,
    BrowserWindow,
    ipcMain: { handle: register, on: register },
    session: { defaultSession: { webRequest: { onHeadersReceived: () => {}, onBeforeSendHeaders: () => {} } } },
    nativeImage: {}, shell: {},
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => {} },
    dialog: { showMessageBoxSync: electron.askToClose },
  };
});
vi.mock('electron-updater', async () => {
  const { EventEmitter: Emitter } = await import('events');
  electron.updater = Object.assign(new Emitter(), { quitAndInstall: vi.fn() });
  return { autoUpdater: electron.updater };
});
vi.mock('./mcp/mcpMain', () => {
  electron.windowLoading = vi.fn();
  return {
    runMcpRelay: vi.fn(),
    setupMcp: () => ({
      init: async () => {}, isEnabled: () => electron.controlOn, isTunnelEnabled: () => false,
      serveForSession: async () => {}, windowLoading: electron.windowLoading,
    }),
  };
});

describe('closing after an update restart', () => {
  it('asks again when the installation failed: the zones would be lost', async () => {
    await import('./main');
    electron.app.emit('ready');
    electron.handlers.get('menu-state')!({}, { hasZones: true });
    const close = () => {
      const event = { preventDefault: vi.fn() };
      (electron.windows[0] as EventEmitter).emit('close', event);
      return event.preventDefault;
    };

    electron.askToClose.mockReturnValueOnce(0);
    electron.handlers.get('install-update')!();
    expect(electron.updater.quitAndInstall).toHaveBeenCalled();
    expect(close()).not.toHaveBeenCalled();
    expect(electron.askToClose).toHaveBeenCalledTimes(1);

    electron.updater.emit('error', new Error('EACCES'));
    expect(close()).toHaveBeenCalled();
    expect(electron.askToClose).toHaveBeenCalledTimes(2);
  });
});

describe('AI control once the window is closed (macOS keeps the application running)', () => {
  it('is not ready any more, and opens a window again when the relay starts Carto', async () => {
    await import('./main');
    (electron.windows[0] as EventEmitter).emit('closed');
    expect(electron.windowLoading).toHaveBeenCalledTimes(1);

    // Control turned off by the user: the refused assistant brings no window up
    electron.controlOn = false;
    electron.app.emit('second-instance', {}, [], '', { mcpServe: true });
    expect(electron.windows).toHaveLength(1);

    electron.controlOn = true;
    electron.app.emit('second-instance', {}, [], '', { mcpServe: true });
    expect(electron.windows).toHaveLength(2);
    electron.app.emit('second-instance', {}, [], '', { mcpServe: true });
    expect(electron.windows).toHaveLength(2);
  });
});
