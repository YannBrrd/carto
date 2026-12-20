/**
 * Commands the MCP server sends to the application window, and their results. Shared by both
 * processes (no Electron import): main sends `mcp-command`, the renderer answers `mcp-result`
 */

export const MCP_COMMANDS = [
  'get-map-state', 'get-app-state',
  'search-address', 'set-view',
  'set-zones', 'clear-zones',
  'select-style', 'set-map-option', 'set-offline',
  'export',
  'find-features', 'recolor', 'reset-colors',
  'get-style', 'set-style', 'save-style',
] as const;

export type McpCommand = typeof MCP_COMMANDS[number];

export interface McpCommandMessage {
  id: number;
  name: McpCommand;
  args: unknown;
}

export type McpCommandResult =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string };

export const MCP_EXPORT_FORMATS = ['svg', 'png', 'jpeg', 'pdf', 'kml'] as const;
export type McpExportFormat = typeof MCP_EXPORT_FORMATS[number];

/** A result sent by the renderer, or null if it has another shape */
export function parseCommandResult(value: unknown): McpCommandResult | null {
  if (typeof value !== 'object' || value === null) return null;
  const result = value as Record<string, unknown>;
  if (typeof result.id !== 'number') return null;
  if (result.ok === true) return { id: result.id, ok: true, value: result.value };
  if (result.ok === false && typeof result.error === 'string') return { id: result.id, ok: false, error: result.error };
  return null;
}
