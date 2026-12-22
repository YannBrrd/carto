// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { createCartoServer } from './cartoServer';
import { ensureServer, EnsureServerDeps, forwardToApp } from './relay';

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
    await expect(ensureServer(deps)).rejects.toThrow('à temps');
    // The MCP clients give up after 60 s by default: the reason must reach them before
    expect(deps.now()).toBeLessThan(55_000);
    expect(deps.launchApp).toHaveBeenCalledOnce();
  });
});

describe('forwardToApp', () => {
  // A client of the relay, and the application it reaches with `connect`
  async function setup(connect?: () => Promise<Transport>) {
    const invoke = vi.fn(async () => ({ results: ['Lyon'] }));
    const reach = vi.fn(connect ?? (async () => {
      const [relaySide, appSide] = InMemoryTransport.createLinkedPair();
      await createCartoServer('app', { invoke, outputDir: () => '/out' } as any).connect(appSide);
      return relaySide;
    }));
    const relay = createCartoServer('1.2.3', {} as any);
    forwardToApp(relay, reach);
    const [clientSide, relaySide] = InMemoryTransport.createLinkedPair();
    await relay.connect(relaySide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    return { client, reach, invoke };
  }

  it('presents Carto and its tools without reaching the application', async () => {
    const { client, reach } = await setup();
    expect(client.getServerVersion()).toMatchObject({ name: 'carto', version: '1.2.3' });
    expect(client.getInstructions()).toContain('carto_get_state');
    const names = (await client.listTools()).tools.map(tool => tool.name);
    expect(names).toEqual(expect.arrayContaining(['carto_set_zones', 'carto_batch_export']));
    expect((await client.listResources()).resources).toHaveLength(2);
    expect(reach).not.toHaveBeenCalled();
  });

  it('passes each call to the application, reached again each time: it may have been closed', async () => {
    const { client, reach, invoke } = await setup();
    const result = await client.callTool({ name: 'carto_search_address', arguments: { query: 'Lyon' } });
    expect((result.content as { text: string }[])[0].text).toContain('Lyon');
    expect(invoke).toHaveBeenCalledWith('search-address', { query: 'Lyon' });
    await client.readResource({ uri: 'carto://style' });
    expect(reach).toHaveBeenCalledTimes(2);
  });

  it('tells the assistant when the application does not start', async () => {
    const { client } = await setup(async () => { throw new Error('Carto n\'a pas démarré'); });
    const result = await client.callTool({ name: 'carto_get_state', arguments: {} });
    expect(result).toMatchObject({ isError: true, content: [{ text: 'Carto n\'a pas démarré' }] });
  });
});
