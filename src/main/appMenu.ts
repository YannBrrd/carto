/**
 * Application menu: the commands of the application, greyed out from the state the renderer
 * sends. Renderer commands are sent to it (`menu-action`); help, updates and about stay here
 */

import type { MenuItemConstructorOptions } from 'electron';
import { MenuAction, MenuState } from './menuActions';

export interface MenuDeps {
  isPackaged: boolean;
  send: (action: MenuAction) => void;
  openHelp: () => void;
  checkForUpdates: () => void;
  showAbout: () => void;
}

export function buildMenuTemplate(state: MenuState, deps: MenuDeps): MenuItemConstructorOptions[] {
  const command = (label: string, action: MenuAction, enabled = true, accelerator?: string): MenuItemConstructorOptions =>
    ({ label, accelerator, enabled, click: () => deps.send(action) });
  const canExport = state.hasZones && !state.busy;
  const canEditZone = state.hasActiveZone && !state.busy;

  return [
    {
      label: 'Fichier',
      submenu: [
        command('Ouvrir un KML…', 'open-kml', !state.busy, 'CmdOrCtrl+O'),
        command('Ouvrir un fichier OSM…', 'open-osm'),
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
        { type: 'separator' },
        { role: 'quit', label: 'Quitter' },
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
        { role: 'resetZoom', label: 'Zoom par défaut' },
        { role: 'zoomIn', label: 'Zoom avant' },
        { role: 'zoomOut', label: 'Zoom arrière' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    {
      label: 'Aide',
      submenu: [
        { label: 'Aide de Carto', accelerator: 'F1', click: deps.openHelp },
        { type: 'separator' },
        { label: 'Vérifier les mises à jour…', click: deps.checkForUpdates },
        { label: 'À propos de Carto', click: deps.showAbout },
      ],
    },
  ];
}
