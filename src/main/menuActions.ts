/**
 * Commands of the application menu run by the renderer, and the state the renderer sends
 * so the menu greys out what cannot be done. Shared by both processes (no Electron import)
 */

export const MENU_ACTIONS = [
  'open-kml', 'open-osm',
  'export-svg', 'export-png', 'export-jpeg', 'export-pdf', 'export-kml', 'batch-export',
  'new-zone', 'simplify-zone', 'undo-simplification', 'clear-zones',
  'edit-style', 'edit-rules',
] as const;

export type MenuAction = typeof MENU_ACTIONS[number];

export interface MenuState {
  hasZones: boolean;
  canAddZone: boolean;
  hasActiveZone: boolean;
  canUndoSimplification: boolean;
  // Drawing a zone or exporting: zone and export commands wait
  busy: boolean;
}

export const INITIAL_MENU_STATE: MenuState = {
  hasZones: false, canAddZone: true, hasActiveZone: false, canUndoSimplification: false, busy: false,
};

/** The state sent by the renderer, kept only if it has the expected shape */
export function parseMenuState(value: unknown): MenuState | null {
  if (typeof value !== 'object' || value === null) return null;
  const state = value as Record<string, unknown>;
  const keys = Object.keys(INITIAL_MENU_STATE) as (keyof MenuState)[];
  if (!keys.every(key => typeof state[key] === 'boolean')) return null;
  return Object.fromEntries(keys.map(key => [key, state[key]])) as unknown as MenuState;
}
