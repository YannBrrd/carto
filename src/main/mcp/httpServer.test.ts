// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { startMcpHttpServer, McpHttpServer } from './httpServer';

const TOKEN = 'a-test-token-long-enough';

function createServer() {
  const server = new McpServer({ name: 'carto', version: 'test' });
  server.registerTool('echo', { inputSchema: { text: z.string() } }, async ({ text }) => ({ content: [{ type: 'text', text }] }));
  return server;
}

describe('startMcpHttpServer', () => {
  let running: McpHttpServer | null = null;
  afterEach(async () => {
    await running?.close();
    running = null;
  });

  const start = async (ready = true) => {
    running = await startMcpHttpServer({ port: 0, token: TOKEN, createServer, isReady: () => ready });
    return `http://127.0.0.1:${running.port}`;
  };

  it('answers an MCP client that gives the token', async () => {
    const base = await start();
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }));
    const result = await client.callTool({ name: 'echo', arguments: { text: 'bonjour' } });
    expect((result.content as { text: string }[])[0].text).toBe('bonjour');
    await client.close();
  });

  it('refuses a request without the token or from a browser', async () => {
    const base = await start();
    expect((await fetch(`${base}/mcp`, { method: 'POST', body: '{}' })).status).toBe(401);
    const fromPage = await fetch(`${base}/health`, { headers: { Authorization: `Bearer ${TOKEN}`, Origin: 'http://evil.example' } });
    expect(fromPage.status).toBe(403);
  });

  it('answers on the token path when the tunnel access is on, and only then', async () => {
    let tunnel = true;
    running = await startMcpHttpServer({ port: 0, token: TOKEN, createServer, isReady: () => true, tunnel: () => tunnel });
    const url = new URL(`http://127.0.0.1:${running.port}/mcp/${TOKEN}`);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(url));
    const result = await client.callTool({ name: 'echo', arguments: { text: 'tunnel' } });
    expect((result.content as { text: string }[])[0].text).toBe('tunnel');
    await client.close();

    tunnel = false;
    expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(401);
  });

  it('says whether the window is ready', async () => {
    const base = await start(false);
    const health = await fetch(`${base}/health`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(health.status).toBe(503);
    expect(await health.json()).toEqual({ name: 'carto', ready: false });
  });

  it('refuses a body that is not JSON, and the stream methods of sessions', async () => {
    const base = await start();
    const headers = { Authorization: `Bearer ${TOKEN}` };
    expect((await fetch(`${base}/mcp`, { method: 'POST', headers, body: '{oops' })).status).toBe(400);
    expect((await fetch(`${base}/mcp`, { headers })).status).toBe(405);
    expect((await fetch(`${base}/elsewhere`, { headers })).status).toBe(404);
  });
});
