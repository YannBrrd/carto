import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useMenuActions, useMenuState } from './useAppMenu';
import { INITIAL_MENU_STATE } from '../../main/menuActions';

afterEach(() => {
  delete (window as any).electronAPI;
});

function stubMenu() {
  const listeners = new Set<(action: string) => void>();
  const setMenuState = vi.fn();
  (window as any).electronAPI = {
    setMenuState,
    onMenuAction: (callback: (action: string) => void) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
  return { setMenuState, send: (action: string) => listeners.forEach(listener => listener(action)), listeners };
}

describe('useMenuActions', () => {
  it('runs the latest handler of the action the menu sends, and ignores the others', () => {
    const menu = stubMenu();
    const [first, second] = [vi.fn(), vi.fn()];
    const { rerender } = renderHook(({ handler }) => useMenuActions({ 'open-kml': handler }), { initialProps: { handler: first } });
    rerender({ handler: second });
    menu.send('open-kml');
    menu.send('edit-style');
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    expect(menu.listeners.size).toBe(1);
  });

  it('stops listening when unmounted', () => {
    const menu = stubMenu();
    const { unmount } = renderHook(() => useMenuActions({ 'open-kml': vi.fn() }));
    unmount();
    expect(menu.listeners.size).toBe(0);
  });

  it('does nothing outside Electron', () => {
    expect(() => renderHook(() => useMenuActions({ 'open-kml': vi.fn() }))).not.toThrow();
  });
});

describe('useMenuState', () => {
  it('sends the state once, then only when it changes', () => {
    const menu = stubMenu();
    const { rerender } = renderHook(({ state }) => useMenuState(state), { initialProps: { state: INITIAL_MENU_STATE } });
    rerender({ state: { ...INITIAL_MENU_STATE } });
    rerender({ state: { ...INITIAL_MENU_STATE, hasZones: true } });
    expect(menu.setMenuState.mock.calls).toEqual([[INITIAL_MENU_STATE], [{ ...INITIAL_MENU_STATE, hasZones: true }]]);
  });
});
