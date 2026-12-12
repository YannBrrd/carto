/**
 * Link with the application menu: the commands it sends, and the state that greys out its items
 */

import { useEffect, useRef } from 'react';
import type { MenuAction, MenuState } from '../../main/menuActions';

/** Runs the handler of each menu command this component handles (the latest one given) */
export function useMenuActions(handlers: Partial<Record<MenuAction, () => void>>): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  useEffect(() => window.electronAPI?.onMenuAction?.(action => handlersRef.current[action]?.()), []);
}

/** Sends this component's part of the menu state when it changes */
export function useMenuState(state: Partial<MenuState>): void {
  const key = JSON.stringify(state);
  useEffect(() => {
    window.electronAPI?.setMenuState?.(JSON.parse(key));
  }, [key]);
}
