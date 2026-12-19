// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { checkMcpRequest } from './httpGuard';

const config = { port: 47821, token: 'secret-token' };
const good = { host: '127.0.0.1:47821', authorization: 'Bearer secret-token' };

describe('checkMcpRequest', () => {
  it('lets a local request with the token through', () => {
    expect(checkMcpRequest(good, config)).toBeNull();
    expect(checkMcpRequest({ ...good, host: 'localhost:47821' }, config)).toBeNull();
    expect(checkMcpRequest({ ...good, host: 'LOCALHOST:47821' }, config)).toBeNull();
  });

  it('refuses another host: DNS rebinding', () => {
    expect(checkMcpRequest({ ...good, host: 'evil.example:47821' }, config)?.status).toBe(403);
    expect(checkMcpRequest({ ...good, host: '127.0.0.1:80' }, config)?.status).toBe(403);
    expect(checkMcpRequest({ ...good, host: undefined }, config)?.status).toBe(403);
  });

  it('refuses requests made by a browser', () => {
    expect(checkMcpRequest({ ...good, origin: 'http://127.0.0.1:47821' }, config)?.status).toBe(403);
  });

  it('refuses a missing or wrong token', () => {
    expect(checkMcpRequest({ host: good.host }, config)?.status).toBe(401);
    expect(checkMcpRequest({ ...good, authorization: 'Bearer secret-tokeN' }, config)?.status).toBe(401);
    expect(checkMcpRequest({ ...good, authorization: 'Bearer secret' }, config)?.status).toBe(401);
    expect(checkMcpRequest({ ...good, authorization: 'secret-token' }, config)?.status).toBe(401);
  });
});
