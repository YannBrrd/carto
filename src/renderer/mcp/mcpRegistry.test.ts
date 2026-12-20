import { describe, it, expect, vi } from 'vitest';
import { createMcpRegistry } from './mcpRegistry';
import type { McpCommandResult } from '../../main/mcp/protocol';

function setup() {
  let deliver: (message: unknown) => void = () => {};
  const replies: McpCommandResult[] = [];
  const api = {
    onCommand: vi.fn((callback: (message: unknown) => void) => { deliver = callback; return () => {}; }),
    reply: (result: McpCommandResult) => { replies.push(result); },
    ready: vi.fn(),
  };
  const registry = createMcpRegistry(api);
  const send = async (message: unknown) => {
    deliver(message);
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  return { api, registry, replies, send };
}

describe('createMcpRegistry', () => {
  it('runs the handler of the command and replies with its value', async () => {
    const { registry, replies, send } = setup();
    registry.register('get-map-state', async args => ({ echo: args }));
    await send({ id: 7, name: 'get-map-state', args: { a: 1 } });
    expect(replies).toEqual([{ id: 7, ok: true, value: { echo: { a: 1 } } }]);
  });

  it('replies with the error of the handler, or of an unknown command', async () => {
    const { registry, replies, send } = setup();
    registry.register('export', () => { throw new Error('Aucune zone.'); });
    await send({ id: 1, name: 'export' });
    await send({ id: 2, name: 'clear-zones' });
    await send({ name: 'export' });
    expect(replies).toEqual([
      { id: 1, ok: false, error: 'Aucune zone.' },
      { id: 2, ok: false, error: expect.stringContaining('clear-zones') },
    ]);
  });

  it('listens once, and says ready after the first registrations', async () => {
    const { api, registry } = setup();
    registry.register('get-map-state', () => 1);
    registry.register('get-app-state', () => 2);
    expect(api.ready).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(api.ready).toHaveBeenCalledOnce();
    expect(api.onCommand).toHaveBeenCalledOnce();
  });

  it('forgets a handler when its component unregisters it, not a newer one', async () => {
    const { registry, replies, send } = setup();
    const off = registry.register('get-map-state', () => 'old');
    registry.register('get-map-state', () => 'new');
    off();
    await send({ id: 1, name: 'get-map-state' });
    expect(replies[0]).toEqual({ id: 1, ok: true, value: 'new' });
  });
});
