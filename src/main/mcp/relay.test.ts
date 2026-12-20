// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ensureServer, EnsureServerDeps, pipeTransports } from './relay';

const endpoint = { port: 47821, token: 'x'.repeat(20) };

function fakeDeps(overrides: Partial<EnsureServerDeps> = {}): EnsureServerDeps {
  let time = 0;
  return {
    readEndpoint: async () => endpoint,
    ping: async () => true,
    launchApp: vi.fn(),
    sleep: async (ms: number) => { time += ms; },
    now: () => time,
    log: () => {},
    ...overrides,
  };
}

describe('ensureServer', () => {
  it('uses the running application', async () => {
    const deps = fakeDeps();
    expect(await ensureServer(deps)).toBe(endpoint);
    expect(deps.launchApp).not.toHaveBeenCalled();
  });

  it('starts the application and waits for its server', async () => {
    // The server answers on the third check after the launch
    let launched = false;
    let checks = 0;
    const up = () => launched && ++checks >= 3;
    const deps = fakeDeps({
      readEndpoint: async () => (launched ? endpoint : null),
      ping: async () => up(),
      launchApp: vi.fn(() => { launched = true; }),
    });
    expect(await ensureServer(deps)).toBe(endpoint);
    expect(deps.launchApp).toHaveBeenCalledOnce();
  });

  it('gives up when the server never answers', async () => {
    const deps = fakeDeps({ ping: async () => false });
    await expect(ensureServer(deps, 3000)).rejects.toThrow('à temps');
    expect(deps.launchApp).toHaveBeenCalledOnce();
  });
});

describe('pipeTransports', () => {
  it('lets a client talk to a server through the relay, and closes both sides', async () => {
    const server = new McpServer({ name: 'carto', version: 'test' });
    server.registerTool('ping', {}, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
    const [clientSide, relayIn] = InMemoryTransport.createLinkedPair();
    const [relayOut, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const piped = pipeTransports(relayIn, relayOut, () => {});

    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const result = await client.callTool({ name: 'ping', arguments: {} });
    expect((result.content as { text: string }[])[0].text).toBe('pong');

    await client.close();
    await expect(piped).resolves.toBeUndefined();
  });
});
