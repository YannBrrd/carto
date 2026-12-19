// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRendererBridge } from './rendererBridge';
import type { McpCommandMessage } from './protocol';

describe('createRendererBridge', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('settles a command on the result with its id', async () => {
    const sent: McpCommandMessage[] = [];
    const bridge = createRendererBridge(message => { sent.push(message); return true; });
    bridge.setReady(true);
    const first = bridge.invoke('get-map-state');
    const second = bridge.invoke('get-app-state', { a: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map(message => message.name)).toEqual(['get-map-state', 'get-app-state']);
    expect(sent[1].args).toEqual({ a: 1 });
    bridge.receive({ id: sent[1].id, ok: true, value: 'two' });
    bridge.receive({ id: sent[0].id, ok: false, error: 'Raté' });
    await expect(second).resolves.toBe('two');
    await expect(first).rejects.toThrow('Raté');
  });

  it('waits until the window is ready', async () => {
    const send = vi.fn(() => true);
    const bridge = createRendererBridge(send);
    const result = bridge.invoke('get-map-state');
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).not.toHaveBeenCalled();
    bridge.setReady(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledOnce();
    bridge.receive({ id: (send.mock.calls[0] as unknown as [McpCommandMessage])[0].id, ok: true, value: 1 });
    await expect(result).resolves.toBe(1);
  });

  it('fails when the window is not ready in time', async () => {
    const bridge = createRendererBridge(() => true);
    const result = bridge.invoke('get-map-state', {}, 500);
    const check = expect(result).rejects.toThrow('pas prête');
    await vi.advanceTimersByTimeAsync(501);
    await check;
  });

  it('fails after the timeout and drops the late answer', async () => {
    const sent: McpCommandMessage[] = [];
    const bridge = createRendererBridge(message => { sent.push(message); return true; });
    bridge.setReady(true);
    const result = bridge.invoke('export', {}, 1000);
    const check = expect(result).rejects.toThrow('à temps');
    await vi.advanceTimersByTimeAsync(1001);
    await check;
    expect(() => bridge.receive({ id: sent[0].id, ok: true, value: 'late' })).not.toThrow();
  });

  it('fails at once without a window', async () => {
    const bridge = createRendererBridge(() => false);
    bridge.setReady(true);
    await expect(bridge.invoke('get-map-state')).rejects.toThrow('Aucune fenêtre');
  });

  it('fails the pending commands when the window reloads', async () => {
    const bridge = createRendererBridge(() => true);
    bridge.setReady(true);
    const result = bridge.invoke('get-map-state');
    await vi.advanceTimersByTimeAsync(0);
    bridge.setReady(false);
    await expect(result).rejects.toThrow('rechargée');
    expect(bridge.isReady()).toBe(false);
  });

  it('ignores results of another shape', () => {
    const bridge = createRendererBridge(() => true);
    expect(() => bridge.receive('nope')).not.toThrow();
    expect(() => bridge.receive({ id: 'x', ok: true })).not.toThrow();
  });
});
