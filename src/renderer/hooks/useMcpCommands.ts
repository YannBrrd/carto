/**
 * MCP commands handled by a component (the latest handlers given), as useMenuActions does
 * for the menu
 */

import { useEffect, useRef } from 'react';
import type { McpCommand } from '../../main/mcp/protocol';
import { mcpRegistry, McpHandler } from '../mcp/mcpRegistry';

export function useMcpCommands(handlers: Partial<Record<McpCommand, McpHandler>>): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const names = Object.keys(handlers).sort().join(',');
  useEffect(() => {
    const registry = mcpRegistry();
    if (!registry) return;
    const unregister = (names.split(',').filter(Boolean) as McpCommand[]).map(name =>
      registry.register(name, args => handlersRef.current[name]!(args)));
    return () => unregister.forEach(off => off());
  }, [names]);
}
