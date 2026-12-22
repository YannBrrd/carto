// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as path from 'path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerExportTools, ExportToolDeps } from './exportTools';
import { createExportJobs } from './exportJobs';
import type { HiddenJobSink } from '../hiddenJobs';

const OUT = path.resolve('/carto-mcp');
const abs = (...parts: string[]) => (process.platform === 'win32' ? `C:\\${parts.join('\\')}` : `/${parts.join('/')}`);

async function connect(deps: Partial<ExportToolDeps> = {}, finish?: (sink: HiddenJobSink, payload: any) => void) {
  const payloads: any[] = [];
  const sinks: HiddenJobSink[] = [];
  const jobs = createExportJobs((payload, sink) => {
    payloads.push(payload);
    sinks.push(sink);
    finish?.(sink, payload);
    return { cancel: () => sink.done(2) };
  });
  const server = new McpServer({ name: 'carto', version: 'test' });
  registerExportTools(server, {
    jobs,
    outputDir: () => OUT,
    loadProfile: async () => '{"formats":["pdf"]}',
    kindOf: async file => (file.endsWith('.pbf') ? 'file' : file.includes('territoires') ? 'directory' : null),
    waitMs: 20,
    ...deps,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0].text;
    return { isError: result.isError === true, text, json: () => JSON.parse(text) };
  };
  return { client, call, payloads, sinks };
}

const bbox = { south: 45.75, west: 4.83, north: 45.77, east: 4.85 };
const doneTerritory = (sink: HiddenJobSink, payload: any) => {
  const outputs = payload.formats.map((format: string) => payload.territory.file.replace(/kml$/, format));
  sink.progress({ index: 1, total: 1, file: payload.territory.file, row: { file: payload.territory.file, status: 'ok', message: '', outputs, sizesKB: [1], durationMs: 5 } });
  sink.done(0);
};

describe('Carto MCP export tools', () => {
  it('lists the export tools', async () => {
    const { client } = await connect();
    expect((await client.listTools()).tools.map(tool => tool.name).sort()).toEqual([
      'carto_batch_export', 'carto_export_cancel', 'carto_export_status', 'carto_render_territory',
    ]);
  });

  it('renders a territory in the output folder with the batch profile, and waits for it', async () => {
    const { call, payloads } = await connect({}, doneTerritory);
    const result = await call('carto_render_territory', { bbox, path: 'lyon\\centre.pdf', formats: ['svg', 'png'] });
    expect(result.isError).toBe(false);
    expect(payloads[0]).toEqual({
      input: '', output: OUT, profileText: '{"formats":["pdf"]}', formats: ['svg', 'png'],
      overwrite: false, refresh: false, osmFile: undefined,
      territory: { file: 'lyon/centre.kml', zones: { polygons: undefined, kml: undefined, bbox } },
    });
    expect(result.json()).toMatchObject({ status: 'done', counts: { ok: 1 } });
    expect(result.json().rows[0].outputs).toEqual([path.join(OUT, 'lyon', 'centre.svg'), path.join(OUT, 'lyon', 'centre.png')]);
  });

  it('gives the job to follow when the territory takes longer', async () => {
    const { call } = await connect();
    expect((await call('carto_render_territory', { bbox, path: 'a' })).json()).toMatchObject({ jobId: 'export-1', status: 'running' });
  });

  it('refuses a path outside the output folder, two zone sources and a wrong OSM file', async () => {
    const { call, payloads } = await connect();
    expect((await call('carto_render_territory', { bbox, path: '../dehors' })).text).toContain('hors du dossier');
    expect((await call('carto_render_territory', { bbox, kml: '<kml/>', path: 'a' })).text).toContain('une seule source');
    expect((await call('carto_render_territory', { bbox, path: 'a', osmPath: 'idf.osm.pbf' })).text).toContain('osmPath');
    expect(payloads).toHaveLength(0);
  });

  it('refuses network paths before touching them', async () => {
    const kindOf = vi.fn(async (file: string) => (file.endsWith('.pbf') ? 'file' as const : 'directory' as const));
    const { call, payloads } = await connect({ kindOf });
    expect((await call('carto_render_territory', { bbox, path: 'a', osmPath: '//evil.example/share/a.osm.pbf' })).isError).toBe(true);
    expect((await call('carto_batch_export', { input: '//evil.example/share', output: 'a' })).isError).toBe(true);
    expect(kindOf).not.toHaveBeenCalled();
    expect(payloads).toHaveLength(0);
  });

  it('starts a batch into a folder of the output folder and returns at once', async () => {
    const { call, payloads } = await connect();
    const osmPath = abs('data', 'idf.osm.pbf');
    const result = await call('carto_batch_export', { input: abs('territoires'), output: 'lots/2026/', osmPath, refresh: true, styleId: 'osm-carto' });
    expect(payloads[0]).toMatchObject({ input: abs('territoires'), output: path.join(OUT, 'lots', '2026'), osmFile: osmPath, refresh: true, overwrite: false, styleId: 'osm-carto' });
    expect(payloads[0]).not.toHaveProperty('territory');
    expect(result.json()).toMatchObject({ jobId: 'export-1', kind: 'batch', status: 'running', report: path.join(OUT, 'lots', '2026', 'rapport.csv') });
  });

  it('refuses a batch whose input is not an absolute folder, or whose output leaves the output folder', async () => {
    const { call, payloads } = await connect();
    expect((await call('carto_batch_export', { input: 'territoires', output: 'a' })).text).toContain('input');
    expect((await call('carto_batch_export', { input: abs('ailleurs'), output: 'a' })).text).toContain('input');
    expect((await call('carto_batch_export', { input: abs('territoires'), output: '../a' })).text).toContain('hors du dossier');
    expect(payloads).toHaveLength(0);
  });

  it('follows, waits for and cancels the last export', async () => {
    const { call, sinks } = await connect();
    await call('carto_batch_export', { input: abs('territoires'), output: 'lot' });
    expect((await call('carto_render_territory', { bbox, path: 'a' })).text).toContain('déjà en cours');

    sinks[0].progress({ index: 0, total: 3, file: 'a.kml' });
    expect((await call('carto_export_status')).json()).toMatchObject({ status: 'running', progress: { done: 0, total: 3, current: 'a.kml' } });
    expect((await call('carto_export_cancel', { jobId: 'export-1' })).json()).toMatchObject({ status: 'cancelled' });
    expect((await call('carto_export_status', { jobId: 'export-1', wait: true })).json().status).toBe('cancelled');
    expect((await call('carto_export_status', { jobId: 'export-7' })).isError).toBe(true);
  });

  it('says when no export was started', async () => {
    const { call } = await connect();
    expect((await call('carto_export_status')).text).toContain('Aucun export');
  });
});
