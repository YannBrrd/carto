/**
 * Checks of a request to the local MCP server: the token, and the Host and Origin headers.
 * A web page could otherwise reach 127.0.0.1 through the browser (DNS rebinding): browsers
 * always send an Origin on such requests, AI clients do not
 */

import { timingSafeEqual } from 'crypto';

export interface GuardConfig {
  port: number;
  token: string;
  /**
   * Tunnel access (ChatGPT on the web): POST /mcp/<token> from any host, for clients that
   * cannot send the bearer token and reach Carto through a public tunnel
   */
  tunnel?: boolean;
}

/** Path of the tunnel access */
export const tunnelPath = (token: string) => `/mcp/${token}`;

export interface RequestHeaders {
  host?: string;
  origin?: string;
  authorization?: string;
  /** Path of the request, without its query */
  path?: string;
}

export interface Refusal {
  status: number;
  message: string;
}

const sameSecret = (given: string, expected: string): boolean => {
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Why a request is refused, or null when it may go through */
export function checkMcpRequest(headers: RequestHeaders, config: GuardConfig): Refusal | null {
  if (config.tunnel && headers.path?.startsWith('/mcp/') && sameSecret(headers.path, tunnelPath(config.token))) {
    return headers.origin === undefined ? null : { status: 403, message: 'Les requêtes de navigateur ne sont pas acceptées.' };
  }
  const allowedHosts = [`127.0.0.1:${config.port}`, `localhost:${config.port}`];
  if (!headers.host || !allowedHosts.includes(headers.host.toLowerCase())) {
    return { status: 403, message: 'Hôte non autorisé.' };
  }
  if (headers.origin !== undefined) {
    return { status: 403, message: 'Les requêtes de navigateur ne sont pas acceptées.' };
  }
  const match = /^Bearer\s+(\S+)$/i.exec(headers.authorization ?? '');
  if (!match || !sameSecret(match[1], config.token)) {
    return { status: 401, message: 'Jeton manquant ou invalide.' };
  }
  return null;
}
