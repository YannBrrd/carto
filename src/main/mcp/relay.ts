/**
 * `carto --mcp`: the stdio side of the MCP server, for clients that start a process (Claude
 * Desktop, Claude Code, Gemini CLI, Cursor...). It presents the tools by itself and passes the
 * calls to the server of the application, started at the first one if none answers, so that
 * stdio and HTTP clients drive the same window
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  CallToolRequestSchema, CallToolResultSchema, ReadResourceRequestSchema, ReadResourceResultSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { McpEndpoint } from './endpointFile';
import { failure } from './tools';

export interface EnsureServerDeps {
  readEndpoint: () => Promise<McpEndpoint | null>;
  /** Whether the server of the endpoint answers and its window is ready */
  ping: (endpoint: McpEndpoint) => Promise<boolean>;
  /** Starts the application with its MCP server on */
  launchApp: () => void;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (line: string) => void;
}

const POLL_MS = 500;

/** The endpoint of a running server, after starting the application if needed. Gives up before the MCP clients do (60 s by default), so that they get the reason */
export async function ensureServer(deps: EnsureServerDeps, timeoutMs = 45_000): Promise<McpEndpoint> {
  const current = await deps.readEndpoint();
  if (current && await deps.ping(current)) return current;

  deps.log('Carto ne répond pas : démarrage de l\'application...');
  deps.launchApp();
  const deadline = deps.now() + timeoutMs;
  while (deps.now() < deadline) {
    await deps.sleep(POLL_MS);
    // The application may create the file (first start) or change the token
    const endpoint = await deps.readEndpoint();
    if (endpoint && await deps.ping(endpoint)) return endpoint;
  }
  throw new Error('Carto n\'a pas démarré son serveur MCP à temps, ou le pilotage par IA y a été désactivé (menu Fichier).');
}

// The tools have their own shorter time limits (up to 3 minutes, waiting for the user or an export)
const REQUEST_TIMEOUT_MS = 10 * 60_000;

/**
 * Sends the tool calls and resource reads of the relay's server to the application, which
 * `connect` reaches, starting it if needed. The server answers the rest itself: assistants
 * connect at their own start, which must not open Carto
 */
export function forwardToApp(server: McpServer, connect: () => Promise<Transport>): void {
  const withApp = async <T>(action: (app: Client) => Promise<T>): Promise<T> => {
    const app = new Client({ name: 'carto-relay', version: '1' });
    try {
      await app.connect(await connect());
      return await action(app);
    } finally {
      await app.close();
    }
  };
  server.server.setRequestHandler(CallToolRequestSchema, (request, { signal }) =>
    withApp(app => app.request(request, CallToolResultSchema, { signal, timeout: REQUEST_TIMEOUT_MS })).catch(failure));
  server.server.setRequestHandler(ReadResourceRequestSchema, (request, { signal }) =>
    withApp(app => app.request(request, ReadResourceResultSchema, { signal, timeout: REQUEST_TIMEOUT_MS })));
}
