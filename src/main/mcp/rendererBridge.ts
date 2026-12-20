/**
 * Requests from the MCP server to the application window: each command carries an id, and
 * its promise settles on the result with the same id, or fails after a timeout. Commands wait
 * until the window says it is ready (its command handlers are registered)
 */

import { McpCommand, McpCommandMessage, parseCommandResult } from './protocol';

export const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;

export interface RendererBridge {
  invoke: (name: McpCommand, args?: unknown, timeoutMs?: number) => Promise<unknown>;
  /** A result sent by the window */
  receive: (value: unknown) => void;
  /** The window can take commands (true), or is loading or closed (false) */
  setReady: (ready: boolean) => void;
  isReady: () => boolean;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** send: delivers a command to the window, false when there is none */
export function createRendererBridge(send: (message: McpCommandMessage) => boolean): RendererBridge {
  let nextId = 1;
  let ready = false;
  const pending = new Map<number, Pending>();
  let waiters: (() => void)[] = [];

  const whenReady = (deadline: number): Promise<void> => {
    if (ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiters = waiters.filter(waiter => waiter !== done);
        reject(new Error('La fenêtre de Carto n\'est pas prête. Réessayez dans quelques secondes.'));
      }, Math.max(0, deadline - Date.now()));
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      waiters.push(done);
    });
  };

  return {
    async invoke(name, args = {}, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS) {
      const deadline = Date.now() + timeoutMs;
      await whenReady(deadline);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Carto n'a pas répondu à temps (${name}).`));
        }, Math.max(0, deadline - Date.now()));
        pending.set(id, { resolve, reject, timer });
        if (!send({ id, name, args })) {
          clearTimeout(timer);
          pending.delete(id);
          reject(new Error('Aucune fenêtre de Carto n\'est ouverte.'));
        }
      });
    },

    receive(value) {
      const result = parseCommandResult(value);
      if (!result) return;
      const request = pending.get(result.id);
      // Late answers, after a timeout, are dropped
      if (!request) return;
      pending.delete(result.id);
      clearTimeout(request.timer);
      if (result.ok) request.resolve(result.value);
      else request.reject(new Error(result.error));
    },

    setReady(value) {
      ready = value;
      if (ready) {
        const toWake = waiters;
        waiters = [];
        toWake.forEach(wake => wake());
        return;
      }
      // A window that reloads or closes will never answer the commands it had
      for (const [id, request] of pending) {
        clearTimeout(request.timer);
        request.reject(new Error('La fenêtre de Carto a été rechargée ou fermée.'));
        pending.delete(id);
      }
    },

    isReady: () => ready,
  };
}
