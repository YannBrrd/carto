/**
 * `carto --mcp`: the stdio side of the MCP server, for clients that start a process (Claude
 * Desktop, Claude Code, Gemini CLI, Cursor...). It reaches the server of the open application,
 * starting the application if none answers, and passes the messages both ways, so that stdio
 * and HTTP clients drive the same window
 */

import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { McpEndpoint } from './endpointFile';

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

/** The endpoint of a running server, after starting the application if needed */
export async function ensureServer(deps: EnsureServerDeps, timeoutMs = 60_000): Promise<McpEndpoint> {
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
  throw new Error('Carto n\'a pas démarré son serveur MCP à temps.');
}

/** Passes the messages of each transport to the other; settles when one of them closes */
export async function pipeTransports(a: Transport, b: Transport, log: (line: string) => void): Promise<void> {
  let closed = false;
  let finish: () => void = () => {};
  const done = new Promise<void>(resolve => { finish = resolve; });
  const closeBoth = () => {
    if (closed) return;
    closed = true;
    Promise.allSettled([a.close(), b.close()]).then(() => finish());
  };
  const forward = (to: Transport) => (message: Parameters<Transport['send']>[0]) => {
    to.send(message).catch(error => log(`Message non transmis : ${String(error)}`));
  };
  a.onmessage = forward(b);
  b.onmessage = message => {
    // The HTTP transport sends the negotiated protocol version on its next requests
    const version = (message as { result?: { protocolVersion?: unknown } }).result?.protocolVersion;
    if (typeof version === 'string') b.setProtocolVersion?.(version);
    forward(a)(message);
  };
  a.onclose = closeBoth;
  b.onclose = closeBoth;
  a.onerror = error => log(`Erreur : ${error.message}`);
  b.onerror = error => log(`Erreur : ${error.message}`);
  await b.start();
  await a.start();
  return done;
}
