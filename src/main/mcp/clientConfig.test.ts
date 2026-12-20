// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { mcpClientConfig, mcpClientConfigItems, quoteArg } from './clientConfig';

describe('mcpClientConfig', () => {
  const text = mcpClientConfig({
    command: 'C:\\Program Files\\Carto\\Carto.exe', args: [], port: 47821, token: 'the-token',
  });

  it('gives the stdio declaration as JSON', () => {
    const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    expect(JSON.parse(json)).toEqual({
      mcpServers: { carto: { command: 'C:\\Program Files\\Carto\\Carto.exe', args: ['--mcp'] } },
    });
  });

  it('quotes a path with spaces in the Claude Code command', () => {
    expect(text).toContain('claude mcp add carto -- "C:\\Program Files\\Carto\\Carto.exe" --mcp');
  });

  it('gives the HTTP address and the token', () => {
    expect(text).toContain('http://127.0.0.1:47821/mcp');
    expect(text).toContain('Authorization: Bearer the-token');
    expect(text).toContain('claude mcp add --transport http carto http://127.0.0.1:47821/mcp --header "Authorization: Bearer the-token"');
  });

  it('tells how to reach Carto through a tunnel only when the tunnel access is on', () => {
    const base = { command: 'carto', args: [], port: 47821, token: 'the-token' };
    expect(mcpClientConfig(base)).not.toContain('tunnel');
    const text = mcpClientConfig({ ...base, tunnel: true });
    expect(text).toContain('cloudflared tunnel --url http://127.0.0.1:47821');
    expect(text).toContain('https://<adresse du tunnel>/mcp/the-token');
  });

  it('keeps the arguments of development before --mcp', () => {
    const dev = mcpClientConfig({ command: 'electron', args: ['/repo'], port: 1, token: 't' });
    expect(dev).toContain('"args": [\n        "/repo",\n        "--mcp"\n      ]');
  });
});

describe('mcpClientConfigItems', () => {
  const base = { command: 'C:\\Program Files\\Carto\\Carto.exe', args: [], port: 47821, token: 'the-token' };
  const texts = (tunnel: boolean) => mcpClientConfigItems({ ...base, tunnel }).map(item => item.text);

  it('gives each element alone, as the whole text has it', () => {
    const whole = mcpClientConfig(base);
    for (const text of texts(false)) expect(whole, text).toContain(text);
    expect(texts(false)).toEqual(expect.arrayContaining([
      'claude mcp add carto -- "C:\\Program Files\\Carto\\Carto.exe" --mcp', 'http://127.0.0.1:47821/mcp', 'the-token',
    ]));
    expect(JSON.parse(texts(false)[0]).mcpServers.carto.args).toEqual(['--mcp']);
  });

  it('adds the tunnel elements only when the tunnel access is on, with distinct labels', () => {
    expect(texts(false).join('\n')).not.toContain('tunnel');
    expect(texts(true)).toContain('https://<adresse du tunnel>/mcp/the-token');
    const labels = mcpClientConfigItems({ ...base, tunnel: true }).map(item => item.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('quoteArg', () => {
  it('doubles the backslashes that would escape a quote', () => {
    expect(quoteArg('--mcp')).toBe('--mcp');
    expect(quoteArg('C:\\Mes projets\\carto')).toBe('"C:\\Mes projets\\carto"');
    expect(quoteArg('C:\\Mes projets\\')).toBe('"C:\\Mes projets\\\\"');
    expect(quoteArg('a "b"')).toBe('"a \\"b\\""');
    expect(quoteArg('a\\"b c')).toBe('"a\\\\\\"b c"');
  });
});
