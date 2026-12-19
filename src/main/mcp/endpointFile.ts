/**
 * Where the MCP server of the application listens, and its token: userData/mcp.json.
 * The token stays the same from one session to the next, so HTTP clients keep working;
 * `carto --mcp` reads the file to reach the application
 */

import { promises as fs } from 'fs';
import { randomBytes } from 'crypto';

export const DEFAULT_MCP_PORT = 47821;

export interface McpEndpoint {
  port: number;
  token: string;
}

export const newToken = (): string => randomBytes(32).toString('base64url');

export function parseEndpoint(value: unknown): McpEndpoint | null {
  if (typeof value !== 'object' || value === null) return null;
  const { port, token } = value as Record<string, unknown>;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (typeof token !== 'string' || token.length < 16) return null;
  return { port, token };
}

export async function readEndpoint(file: string): Promise<McpEndpoint | null> {
  try {
    return parseEndpoint(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch {
    return null;
  }
}

/** Written through a temporary file, readable by the user only */
export async function writeEndpoint(file: string, endpoint: McpEndpoint): Promise<void> {
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(endpoint, null, 2), { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, file);
}

/** The saved endpoint, or a new one with a fresh token */
export async function loadOrCreateEndpoint(file: string): Promise<McpEndpoint> {
  const saved = await readEndpoint(file);
  if (saved) return saved;
  const endpoint = { port: DEFAULT_MCP_PORT, token: newToken() };
  await writeEndpoint(file, endpoint);
  return endpoint;
}
