/**
 * Commands of the application menu run by the renderer, and the state the renderer sends
 * so the menu greys out what cannot be done. Shared by both processes (no Electron import)
 */

export const MENU_ACTIONS = [
  'open-kml', 'open-osm', 'local-communes',
  'export-svg', 'export-png', 'export-jpeg', 'export-pdf', 'export-kml', 'batch-export',
  'new-zone', 'simplify-zone', 'undo-simplification', 'clear-zones',
  'edit-style', 'edit-rules', 'save-style-as', 'delete-style',
  'preview-export', 'mcp-config',
  'toggle-offline', 'toggle-poi', 'toggle-compass', 'toggle-house-numbers',
] as const;

export type MenuAction = typeof MENU_ACTIONS[number];

export interface MenuState {
  hasZones: boolean;
  canAddZone: boolean;
  hasActiveZone: boolean;
  canUndoSimplification: boolean;
  // Drawing a zone or exporting: zone and export commands wait
  busy: boolean;
  // A custom style is selected (built-in ones cannot be deleted)
  canDeleteStyle: boolean;
  // Checked items
  offlineMode: boolean;
  showPOI: boolean;
  showCompass: boolean;
  showHouseNumbers: boolean;
}

export const INITIAL_MENU_STATE: MenuState = {
  hasZones: false, canAddZone: true, hasActiveZone: false, canUndoSimplification: false, busy: false,
  canDeleteStyle: false, offlineMode: false, showPOI: true, showCompass: true, showHouseNumbers: true,
};

/**
 * The part of the state sent by one component of the renderer (each knows its own part):
 * its known boolean fields only, or null if it has another shape
 */
export function parseMenuState(value: unknown): Partial<MenuState> | null {
  if (typeof value !== 'object' || value === null) return null;
  const state = value as Record<string, unknown>;
  const keys = (Object.keys(INITIAL_MENU_STATE) as (keyof MenuState)[]).filter(key => key in state);
  if (!keys.every(key => typeof state[key] === 'boolean')) return null;
  return Object.fromEntries(keys.map(key => [key, state[key]])) as Partial<MenuState>;
}
