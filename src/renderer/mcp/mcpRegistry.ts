/**
 * Commands of the MCP server in the window: one listener, and a handler per command, each
 * registered by the component that owns its state (useMcpCommands). The window says it is
 * ready once the first handlers are registered
 */

import type { McpCommand, McpCommandResult } from '../../main/mcp/protocol';

export type McpHandler = (args: any) => unknown;

export interface McpWindowApi {
  onCommand: (callback: (message: unknown) => void) => () => void;
  reply: (result: McpCommandResult) => void;
  ready: () => void;
}

export interface McpRegistry {
  register: (name: McpCommand, handler: McpHandler) => () => void;
}

export function createMcpRegistry(api: McpWindowApi): McpRegistry {
  const handlers = new Map<string, McpHandler>();
  let started = false;

  const handle = async (message: unknown) => {
    const { id, name, args } = (message ?? {}) as { id?: unknown; name?: unknown; args?: unknown };
    if (typeof id !== 'number') return;
    const handler = typeof name === 'string' ? handlers.get(name) : undefined;
    if (!handler) {
      api.reply({ id, ok: false, error: `Commande non disponible dans la fenêtre : ${String(name)}.` });
      return;
    }
    try {
      api.reply({ id, ok: true, value: await handler(args ?? {}) });
    } catch (error) {
      api.reply({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  return {
    register(name, handler) {
      if (!started) {
        started = true;
        api.onCommand(handle);
        // Components register their handlers in the same commit: say ready after all of them
        setTimeout(() => api.ready(), 0);
      }
      handlers.set(name, handler);
      return () => {
        if (handlers.get(name) === handler) handlers.delete(name);
      };
    },
  };
}

let shared: McpRegistry | null = null;

/** The registry of the window, or null outside Electron */
export function mcpRegistry(): McpRegistry | null {
  const api = typeof window !== 'undefined' ? window.electronAPI?.mcp : undefined;
  if (!api) return null;
  return shared ??= createMcpRegistry(api);
}
