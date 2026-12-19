// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_MCP_PORT, loadOrCreateEndpoint, parseEndpoint, readEndpoint, writeEndpoint } from './endpointFile';

describe('endpoint file', () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'carto-mcp-'));
    file = path.join(dir, 'mcp.json');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('creates an endpoint with a long random token, then keeps it', async () => {
    const first = await loadOrCreateEndpoint(file);
    expect(first.port).toBe(DEFAULT_MCP_PORT);
    expect(first.token.length).toBeGreaterThanOrEqual(40);
    expect(await loadOrCreateEndpoint(file)).toEqual(first);
    expect((await loadOrCreateEndpoint(path.join(dir, 'other.json'))).token).not.toBe(first.token);
  });

  it('reads what it wrote, and nothing from a missing or broken file', async () => {
    await writeEndpoint(file, { port: 5000, token: 'a'.repeat(20) });
    expect(await readEndpoint(file)).toEqual({ port: 5000, token: 'a'.repeat(20) });
    expect(await readEndpoint(path.join(dir, 'none.json'))).toBeNull();
    await fs.writeFile(file, '{oops');
    expect(await readEndpoint(file)).toBeNull();
  });

  it('refuses a wrong port or a short token', () => {
    expect(parseEndpoint({ port: 0, token: 'a'.repeat(20) })).toBeNull();
    expect(parseEndpoint({ port: 1.5, token: 'a'.repeat(20) })).toBeNull();
    expect(parseEndpoint({ port: 5000, token: 'short' })).toBeNull();
    expect(parseEndpoint(null)).toBeNull();
  });
});
