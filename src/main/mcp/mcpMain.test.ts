// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as os from 'os';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), getVersion: () => '0', isPackaged: false },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: class {}, dialog: {},
}));
vi.mock('./endpointFile', () => ({ loadOrCreateEndpoint: async () => ({ port: 1, token: 'x'.repeat(20) }) }));
const start = vi.hoisted(() => vi.fn(async () => ({ port: 1, close: async () => {} })));
vi.mock('./httpServer', () => ({ startMcpHttpServer: start }));

import { setupMcp } from './mcpMain';

const setup = () => setupMcp({
  getWindow: () => null,
  preferences: () => ({ get: async () => null, set: async () => {} }) as any,
  serveForSession: false, onChange: () => {}, hiddenJobs: {} as any,
});

describe('serveForSession', () => {
  it('serves the relay of an assistant, until the user turns the control off', async () => {
    const mcp = setup();
    await mcp.serveForSession();
    expect(mcp.isEnabled()).toBe(true);

    await mcp.toggle();
    await mcp.serveForSession();
    expect(mcp.isEnabled()).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);

    await mcp.toggle();
    expect(mcp.isEnabled()).toBe(true);
  });
});
