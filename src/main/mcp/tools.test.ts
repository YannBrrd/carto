// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerCartoTools, ToolDeps } from './tools';

async function connect(deps: Partial<ToolDeps> = {}) {
  const invoke = vi.fn(async (name: string, args?: unknown) => ({ name, args }));
  const server = new McpServer({ name: 'carto', version: 'test' });
  registerCartoTools(server, { invoke, outputDir: () => '/out', ...deps } as ToolDeps);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0].text;
    return { isError: result.isError === true, text, json: () => JSON.parse(text) };
  };
  return { client, invoke, call };
}

describe('Carto MCP recoloring and style tools', () => {
  it('finds and recolors features, and refuses to recolor without saying which', async () => {
    const { call, invoke } = await connect();
    await call('carto_find_features', { category: 'highway', name: 'Foch' });
    expect(invoke).toHaveBeenCalledWith('find-features', { category: 'highway', name: 'Foch' });
    await call('carto_recolor', { color: '#ff0000', kind: 'primary' });
    expect(invoke).toHaveBeenCalledWith('recolor', { color: '#ff0000', kind: 'primary' });
    const everything = await call('carto_recolor', { color: '#ff0000' });
    expect(everything.isError).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('reads, changes and saves the style', async () => {
    const { call, invoke } = await connect();
    await call('carto_get_style');
    await call('carto_set_style', { patch: { backgroundColor: '#fafafa' } });
    await call('carto_save_style', { name: ' Mon style ' });
    expect(invoke.mock.calls.map(c => [c[0], c[1]])).toEqual([
      ['get-style', undefined],
      ['set-style', { patch: { backgroundColor: '#fafafa' } }],
      ['save-style', { name: 'Mon style' }],
    ]);
  });

  it('gives the state and the style as resources', async () => {
    const invoke = vi.fn(async (name: string) => (name === 'get-style' ? { style: { backgroundColor: '#fff' } } : { name }));
    const { client } = await connect({ invoke });
    expect((await client.listResources()).resources.map(resource => resource.uri).sort()).toEqual(['carto://state', 'carto://style']);
    const style = await client.readResource({ uri: 'carto://style' });
    expect(JSON.parse((style.contents[0] as { text: string }).text)).toEqual({ style: { backgroundColor: '#fff' } });
    const state = await client.readResource({ uri: 'carto://state' });
    expect(JSON.parse((state.contents[0] as { text: string }).text)).toMatchObject({ outputDir: '/out' });
  });
});

describe('Carto MCP tools', () => {
  it('lists the live tools', async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map(tool => tool.name);
    expect(names.sort()).toEqual([
      'carto_clear_zones', 'carto_export', 'carto_find_features', 'carto_get_state', 'carto_get_style', 'carto_recolor',
      'carto_reset_colors', 'carto_save_style', 'carto_search_address', 'carto_select_style',
      'carto_set_option', 'carto_set_style', 'carto_set_view', 'carto_set_zones',
    ]);
  });

  it('merges the map and application states with the output folder', async () => {
    const invoke = vi.fn(async (name: string) => (name === 'get-map-state' ? { zones: [] } : { activeStyleId: 'maps' }));
    const { call } = await connect({ invoke });
    expect((await call('carto_get_state')).json()).toEqual({ zones: [], activeStyleId: 'maps', outputDir: '/out' });
  });

  it('sends one zone source, replace by default, and leaves time to confirm', async () => {
    const { call, invoke } = await connect();
    const bbox = { south: 45.7, west: 4.8, north: 45.8, east: 4.9 };
    await call('carto_set_zones', { bbox });
    expect(invoke).toHaveBeenCalledWith('set-zones', { polygons: undefined, kml: undefined, bbox, mode: 'replace' }, 120_000);

    const two = await call('carto_set_zones', { bbox, kml: '<kml/>' });
    expect(two.isError).toBe(true);
    expect(two.text).toContain('une seule source');
  });

  it('reads a KML file given by its absolute path only', async () => {
    const readFile = vi.fn(async () => '<kml>file</kml>');
    const { call, invoke } = await connect({ readFile });
    const absolute = process.platform === 'win32' ? 'C:\\data\\zone.kml' : '/data/zone.kml';
    await call('carto_set_zones', { kmlPath: absolute, mode: 'append' });
    expect(readFile).toHaveBeenCalledWith(absolute);
    expect(invoke).toHaveBeenCalledWith('set-zones', expect.objectContaining({ kml: '<kml>file</kml>', mode: 'append' }), expect.any(Number));

    expect((await call('carto_set_zones', { kmlPath: 'zone.kml' })).isError).toBe(true);
    expect((await call('carto_set_zones', { kmlPath: absolute.replace('.kml', '.txt') })).isError).toBe(true);
    // Opening a network path on Windows sends the credentials of the session to its server
    for (const kmlPath of ['\\\\evil.example\\share\\zone.kml', '//evil.example/share/zone.kml', '\\/evil.example/share/zone.kml']) {
      expect((await call('carto_set_zones', { kmlPath })).isError, kmlPath).toBe(true);
    }
    expect(readFile).toHaveBeenCalledOnce();
  });

  it('refuses polygons of less than three points and coordinates out of range', async () => {
    const { call, invoke } = await connect();
    expect((await call('carto_set_zones', { polygons: [[[45, 4], [45.1, 4]]] })).isError).toBe(true);
    expect((await call('carto_set_zones', { polygons: [[[95, 4], [45.1, 4], [45, 4.1]]] })).isError).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('asks for something to show before moving the map', async () => {
    const { call, invoke } = await connect();
    expect((await call('carto_set_view', {})).isError).toBe(true);
    await call('carto_set_view', { place: 'Lyon' });
    expect(invoke).toHaveBeenCalledWith('set-view', { place: 'Lyon' });
  });

  it('sends the offline option to the application, the others to the map', async () => {
    const { call, invoke } = await connect();
    await call('carto_set_option', { option: 'offline', value: true });
    await call('carto_set_option', { option: 'poi', value: false });
    expect(invoke).toHaveBeenNthCalledWith(1, 'set-offline', { value: true });
    expect(invoke).toHaveBeenNthCalledWith(2, 'set-map-option', { option: 'poi', value: false });
  });

  it('exports without replacing by default, with a long timeout', async () => {
    const { call, invoke } = await connect();
    await call('carto_export', { format: 'pdf', path: 'lyon/centre' });
    expect(invoke).toHaveBeenCalledWith('export', { format: 'pdf', path: 'lyon/centre', overwrite: false }, 180_000);
    expect((await call('carto_export', { format: 'gif', path: 'x' })).isError).toBe(true);
  });

  it('gives the error of the application as a tool error', async () => {
    const invoke = vi.fn(async () => { throw new Error('Aucune zone à exporter.'); });
    const { call } = await connect({ invoke });
    const result = await call('carto_export', { format: 'svg', path: 'x' });
    expect(result).toMatchObject({ isError: true, text: 'Aucune zone à exporter.' });
  });
});
