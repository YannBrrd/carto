/**
 * Checks of a request to the local MCP server: the token, and the Host and Origin headers.
 * A web page could otherwise reach 127.0.0.1 through the browser (DNS rebinding): browsers
 * always send an Origin on such requests, AI clients do not
 */

import { timingSafeEqual } from 'crypto';

export interface GuardConfig {
  port: number;
  token: string;
}

export interface RequestHeaders {
  host?: string;
  origin?: string;
  authorization?: string;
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
