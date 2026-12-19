/**
 * Local HTTP endpoint of the MCP server (Streamable HTTP, stateless): POST /mcp carries the
 * protocol, GET /health says whether the application window can take commands. It listens on
 * 127.0.0.1 only, and every request needs the token (httpGuard.ts)
 */

import * as http from 'http';
import type { AddressInfo } from 'net';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { checkMcpRequest } from './httpGuard';

export interface McpHttpServerOptions {
  port: number;
  token: string;
  /** A server with the tools registered, for one request */
  createServer: () => McpServer;
  /** Whether the application window can take commands */
  isReady: () => boolean;
  /** Whether the tunnel access (POST /mcp/<token>) is on */
  tunnel?: () => boolean;
}

export interface McpHttpServer {
  port: number;
  close: () => Promise<void>;
}

// A KML given as text can be large; anything beyond is not a Carto request
const MAX_BODY_BYTES = 20 * 1024 * 1024;

const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
};

const rpcError = (res: http.ServerResponse, status: number, message: string) =>
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null });

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Requête trop volumineuse.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON invalide.'));
      }
    });
    req.on('error', reject);
  });
}

export function startMcpHttpServer(options: McpHttpServerOptions): Promise<McpHttpServer> {
  let port = options.port;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const tunnel = options.tunnel?.() === true;
    const refusal = checkMcpRequest({
      host: req.headers.host,
      origin: req.headers.origin,
      authorization: req.headers.authorization,
      path: url.pathname,
    }, { port, token: options.token, tunnel });
    if (refusal) return rpcError(res, refusal.status, refusal.message);

    if (url.pathname === '/health' && req.method === 'GET') {
      const ready = options.isReady();
      return sendJson(res, ready ? 200 : 503, { name: 'carto', ready });
    }
    // Past the guard, a path under /mcp/ is the token path of the tunnel access
    const isMcp = url.pathname === '/mcp' || (tunnel && url.pathname.startsWith('/mcp/'));
    if (!isMcp) return rpcError(res, 404, 'Introuvable.');
    // Stateless: no session stream to open (GET) or to end (DELETE)
    if (req.method !== 'POST') return rpcError(res, 405, 'Méthode non prise en charge.');

    let body: unknown;
    try {
      body = await readBody(req);
    } catch (error) {
      return rpcError(res, 400, error instanceof Error ? error.message : String(error));
    }

    const mcp = options.createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close().catch(() => {});
      mcp.close().catch(() => {});
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (!res.headersSent) rpcError(res, 500, error instanceof Error ? error.message : String(error));
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', reject);
      port = (server.address() as AddressInfo).port;
      resolve({
        port,
        close: () => new Promise(done => {
          server.closeAllConnections();
          server.close(() => done());
        }),
      });
    });
  });
}
