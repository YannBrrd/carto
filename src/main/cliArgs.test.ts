import { describe, it, expect } from 'vitest';
import { parseCliArgs, CLI_USAGE } from './cliArgs';

// Packaged: [executable, ...arguments]; development: [electron, '.', ...arguments]
const packaged = (...args: string[]) => parseCliArgs(['/opt/Carto/carto', ...args]);

describe('parseCliArgs', () => {
  it('starts the application without --batch', () => {
    expect(packaged()).toEqual({ mode: 'gui' });
    expect(parseCliArgs(['electron', '.'])).toEqual({ mode: 'gui' });
    // Chromium switches and a file opened with the app are not a batch
    expect(packaged('--no-sandbox', 'carte.osm')).toEqual({ mode: 'gui' });
  });

  it('relays MCP over stdio with --mcp, before anything else', () => {
    expect(packaged('--mcp')).toEqual({ mode: 'mcp' });
    expect(parseCliArgs(['electron', '.', '--mcp'])).toEqual({ mode: 'mcp' });
    expect(packaged('--mcp', '--batch', '--input', 'kml')).toEqual({ mode: 'mcp' });
  });

  it('starts the application with its MCP server on with --mcp-serve', () => {
    expect(packaged('--mcp-serve')).toEqual({ mode: 'gui', mcpServe: true });
  });

  it('documents --mcp', () => {
    expect(CLI_USAGE).toContain('carto --mcp');
  });

  it('reads a batch: input and output folders, optional profile, formats and overwrite', () => {
    expect(packaged('--batch', '--input', 'kml', '--output', 'out')).toEqual({
      mode: 'batch', input: 'kml', output: 'out', overwrite: false, refresh: false,
    });
    expect(parseCliArgs(['electron', '.', '--batch', '--input=kml dir', '--output', 'out', '--profile', 'p.json', '--formats', 'pdf,png', '--overwrite'])).toEqual({
      mode: 'batch', input: 'kml dir', output: 'out', profile: 'p.json', formats: ['pdf', 'png'], overwrite: true, refresh: false,
    });
  });

  it('accepts short names and repeated formats once', () => {
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '-f', 'png,PNG, jpeg')).toMatchObject({ formats: ['png', 'jpeg'] });
  });

  it('accepts the formats as PowerShell passes an unquoted list: separated by spaces', () => {
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--formats', 'pdf png')).toMatchObject({ formats: ['pdf', 'png'] });
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--formats', 'pdf png gif')).toEqual({ mode: 'error', message: 'Format inconnu : gif (pdf, png, jpeg, svg).' });
  });

  it('ignores Chromium switches around the batch arguments', () => {
    expect(packaged('--no-sandbox', '--batch', '--input', 'in', '--output', 'out', '--ozone-platform=headless'))
      .toMatchObject({ mode: 'batch', input: 'in', output: 'out' });
  });

  it('reads the data from an OSM PBF file, or downloads it again instead of using the cache', () => {
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--osm', 'ile-de-france.osm.pbf')).toMatchObject({ osm: 'ile-de-france.osm.pbf', refresh: false });
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--refresh')).toMatchObject({ refresh: true });
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--osm')).toEqual({ mode: 'error', message: expect.stringContaining('--osm') });
  });

  it('refuses --refresh with a local file, which has no cache', () => {
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--osm', 'f.osm.pbf', '--refresh'))
      .toEqual({ mode: 'error', message: expect.stringContaining('--refresh') });
  });

  it('gives the usage when asked', () => {
    expect(packaged('--batch', '--help')).toEqual({ mode: 'help' });
    expect(packaged('--help')).toEqual({ mode: 'help' });
    expect(CLI_USAGE).toContain('--batch');
    expect(CLI_USAGE).toContain('--input');
    expect(CLI_USAGE).toContain('--osm');
    expect(CLI_USAGE).toContain('--refresh');
  });

  it('refuses a batch without input or output folder, or with an unknown format, with a French message', () => {
    expect(packaged('--batch', '--output', 'out')).toEqual({ mode: 'error', message: expect.stringContaining('--input') });
    expect(packaged('--batch', '--input', 'in')).toEqual({ mode: 'error', message: expect.stringContaining('--output') });
    expect(packaged('--batch', '--input')).toEqual({ mode: 'error', message: expect.stringContaining('--input') });
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--formats', 'pdf,gif')).toEqual({ mode: 'error', message: expect.stringContaining('gif') });
    expect(packaged('--batch', '-i', 'in', '-o', 'out', '--formats', '')).toEqual({ mode: 'error', message: expect.stringContaining('format') });
  });
});
