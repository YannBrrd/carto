/**
 * Application menu: the commands of the application, greyed out from the state the renderer
 * sends. Renderer commands are sent to it (`menu-action`); help, updates and about stay here
 */

import type { MenuItemConstructorOptions } from 'electron';
import { MenuAction, MenuState } from './menuActions';

export interface MenuDeps {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  send: (action: MenuAction) => void;
  openHelp: (section?: string) => void;
  checkForUpdates: () => void;
  showAbout: () => void;
  /** Control by AI clients (MCP server): handled in the main process */
  mcp: {
    enabled: boolean;
    toggle: () => void;
    tunnel: boolean;
    toggleTunnel: () => void;
    copyConfig: () => void;
    regenerateToken: () => void;
    chooseOutputDir: () => void;
  };
}

export function buildMenuTemplate(state: MenuState, deps: MenuDeps): MenuItemConstructorOptions[] {
  const command = (label: string, action: MenuAction, enabled = true, accelerator?: string): MenuItemConstructorOptions =>
    ({ label, accelerator, enabled, click: () => deps.send(action) });
  // Electron ticks the box itself; the renderer then sends the state back
  const toggle = (label: string, action: MenuAction, checked: boolean): MenuItemConstructorOptions =>
    ({ label, type: 'checkbox', checked, click: () => deps.send(action) });
  const canExport = state.hasZones && !state.busy;
  const canEditZone = state.hasActiveZone && !state.busy;
  const mac = deps.platform === 'darwin';
  const separator: MenuItemConstructorOptions = { type: 'separator' };
  const about: MenuItemConstructorOptions = { label: 'À propos de Carto', click: deps.showAbout };
  const updates: MenuItemConstructorOptions = { label: 'Vérifier les mises à jour…', click: deps.checkForUpdates };

  return [
    // macOS: the menu named after the application comes first and holds about, updates and quit
    ...(mac ? [{
      label: 'Carto',
      submenu: [
        about, separator, updates, separator,
        { role: 'services', label: 'Services' }, separator,
        { role: 'hide', label: 'Masquer Carto' },
        { role: 'hideOthers', label: 'Masquer les autres' },
        { role: 'unhide', label: 'Tout afficher' },
        separator,
        { role: 'quit', label: 'Quitter Carto' },
      ],
    } as MenuItemConstructorOptions] : []),
    {
      label: 'Fichier',
      submenu: [
        command('Ouvrir un KML…', 'open-kml', !state.busy, 'CmdOrCtrl+O'),
        command('Ouvrir un fichier OSM…', 'open-osm'),
        toggle('Mode hors-ligne', 'toggle-offline', state.offlineMode),
        command('Communes hors-ligne…', 'local-communes'),
        { type: 'separator' },
        {
          label: 'Exporter',
          submenu: [
            command('SVG', 'export-svg', canExport),
            command('PNG', 'export-png', canExport),
            command('JPEG', 'export-jpeg', canExport),
            command('PDF géoréférencé', 'export-pdf', canExport),
            command('KML des zones', 'export-kml', canExport),
          ],
        },
        command('Export par lot…', 'batch-export', !state.busy),
        separator,
        { label: 'Pilotage par IA (MCP)', type: 'checkbox', checked: deps.mcp.enabled, click: deps.mcp.toggle },
        { label: 'Accès par tunnel (ChatGPT web)…', type: 'checkbox', checked: deps.mcp.tunnel, enabled: deps.mcp.enabled, click: deps.mcp.toggleTunnel },
        { label: 'Copier la configuration MCP', click: deps.mcp.copyConfig },
        { label: 'Régénérer le jeton MCP…', click: deps.mcp.regenerateToken },
        { label: 'Dossier des exports IA…', click: deps.mcp.chooseOutputDir },
        ...(mac ? [] : [separator, { role: 'quit', label: 'Quitter' } as MenuItemConstructorOptions]),
      ],
    },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' },
        { role: 'redo', label: 'Rétablir' },
        { type: 'separator' },
        { role: 'cut', label: 'Couper' },
        { role: 'copy', label: 'Copier' },
        { role: 'paste', label: 'Coller' },
        { role: 'selectAll', label: 'Tout sélectionner' },
      ],
    },
    {
      label: 'Zones',
      submenu: [
        command('Nouvelle zone', 'new-zone', state.canAddZone && !state.busy, 'CmdOrCtrl+N'),
        command('Simplifier le contour', 'simplify-zone', canEditZone),
        command('Annuler la simplification', 'undo-simplification', canEditZone && state.canUndoSimplification),
        { type: 'separator' },
        command('Effacer toutes les zones', 'clear-zones', state.hasZones && !state.busy),
      ],
    },
    {
      label: 'Style',
      submenu: [
        command('Éditeur de style…', 'edit-style'),
        command('Éditeur de règles…', 'edit-rules'),
        { type: 'separator' },
        command('Enregistrer le style sous…', 'save-style-as'),
        command('Supprimer le style', 'delete-style', state.canDeleteStyle),
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        // A page reload loses the zones: development only
        ...(deps.isPackaged ? [] : [
          { role: 'reload', label: 'Recharger' },
          { role: 'forceReload', label: 'Forcer le rechargement' },
          { role: 'toggleDevTools', label: 'Outils de développement' },
          { type: 'separator' },
        ] as MenuItemConstructorOptions[]),
        command('Aperçu avant export…', 'preview-export', state.hasZones && !state.busy),
        { type: 'separator' },
        toggle('Icônes POI', 'toggle-poi', state.showPOI),
        toggle('Boussole', 'toggle-compass', state.showCompass),
        toggle('Numéros des bâtiments', 'toggle-house-numbers', state.showHouseNumbers),
        { type: 'separator' },
        { role: 'resetZoom', label: 'Zoom par défaut' },
        { role: 'zoomIn', label: 'Zoom avant' },
        { role: 'zoomOut', label: 'Zoom arrière' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    ...(mac ? [{
      label: 'Fenêtre',
      role: 'windowMenu',
      submenu: [
        { role: 'minimize', label: 'Réduire' },
        { role: 'zoom', label: 'Zoom' },
        separator,
        { role: 'front', label: 'Tout ramener au premier plan' },
      ],
    } as MenuItemConstructorOptions] : []),
    {
      label: 'Aide',
      // macOS adds its search field to the menu with this role
      role: mac ? 'help' : undefined,
      submenu: [
        { label: 'Aide de Carto', accelerator: mac ? 'Cmd+?' : 'F1', click: () => deps.openHelp() },
        { label: 'Nouveautés', click: () => deps.openHelp('nouveautes') },
        ...(mac ? [] : [separator, updates, about]),
      ],
    },
  ];
}
