import { describe, it, expect, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate, MenuDeps } from './appMenu';
import { INITIAL_MENU_STATE, MENU_ACTIONS, MenuState, parseMenuState } from './menuActions';

const deps = (overrides: Partial<MenuDeps> = {}): MenuDeps => ({
  isPackaged: true, platform: 'linux', send: vi.fn(), openHelp: vi.fn(), checkForUpdates: vi.fn(), showAbout: vi.fn(),
  mcp: { enabled: false, toggle: vi.fn(), tunnel: false, toggleTunnel: vi.fn(), regenerateToken: vi.fn(), chooseOutputDir: vi.fn() }, ...overrides,
});

const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  template.flatMap(item => [item, ...items((item.submenu as MenuItemConstructorOptions[] | undefined) ?? [])]);

const find = (template: MenuItemConstructorOptions[], label: string) => {
  const item = items(template).find(candidate => candidate.label === label);
  if (!item) throw new Error(`No menu item ${label}`);
  return item;
};

const click = (item: MenuItemConstructorOptions) => (item.click as () => void)();

const state = (overrides: Partial<MenuState> = {}): MenuState => ({ ...INITIAL_MENU_STATE, ...overrides });

describe('buildMenuTemplate', () => {
  it('has the standard menus in order', () => {
    expect(buildMenuTemplate(state(), deps()).map(menu => menu.label))
      .toEqual(['Fichier', 'Édition', 'Zones', 'Style', 'Affichage', 'Aide']);
  });

  it('sends every renderer command once, from the item that names it', () => {
    const send = vi.fn();
    const template = buildMenuTemplate(state({ hasZones: true, hasActiveZone: true, canUndoSimplification: true }), deps({ send }));
    items(template).filter(item => item.click).forEach(click);
    const sent = send.mock.calls.map(([action]) => action);
    expect([...sent].sort()).toEqual([...MENU_ACTIONS].sort());
  });

  it('gives the usual shortcuts', () => {
    const template = buildMenuTemplate(state(), deps());
    expect(find(template, 'Ouvrir un KML…').accelerator).toBe('CmdOrCtrl+O');
    expect(find(template, 'Nouvelle zone').accelerator).toBe('CmdOrCtrl+N');
    expect(find(template, 'Aide de Carto').accelerator).toBe('F1');
  });

  it('greys out the zone and export commands that cannot be done', () => {
    const template = buildMenuTemplate(state({ canAddZone: false }), deps());
    for (const label of ['SVG', 'PNG', 'JPEG', 'PDF géoréférencé', 'KML des zones', 'Aperçu avant export…', 'Simplifier le contour',
      'Annuler la simplification', 'Effacer toutes les zones', 'Nouvelle zone']) {
      expect(find(template, label).enabled).toBe(false);
    }
    expect(find(template, 'Ouvrir un KML…').enabled).not.toBe(false);
    expect(find(template, 'Export par lot…').enabled).not.toBe(false);
  });

  it('enables them when there are zones, a selected one and a simplification to undo', () => {
    const template = buildMenuTemplate(state({ hasZones: true, hasActiveZone: true, canUndoSimplification: true }), deps());
    for (const label of ['SVG', 'Simplifier le contour', 'Annuler la simplification', 'Effacer toutes les zones', 'Nouvelle zone']) {
      expect(find(template, label).enabled).toBe(true);
    }
  });

  it('greys out the zone, file and export commands while a zone is drawn or a map exported', () => {
    const template = buildMenuTemplate(state({ hasZones: true, hasActiveZone: true, busy: true }), deps());
    for (const label of ['Ouvrir un KML…', 'SVG', 'Simplifier le contour', 'Nouvelle zone', 'Export par lot…']) {
      expect(find(template, label).enabled).toBe(false);
    }
  });

  it('keeps the page reload and the developer tools out of the installed application', () => {
    const roles = (template: MenuItemConstructorOptions[]) => items(template).map(item => item.role).filter(Boolean);
    expect(roles(buildMenuTemplate(state(), deps()))).not.toContain('reload');
    expect(roles(buildMenuTemplate(state(), deps()))).not.toContain('forceReload');
    expect(roles(buildMenuTemplate(state(), deps()))).not.toContain('toggleDevTools');
    expect(roles(buildMenuTemplate(state(), deps({ isPackaged: false })))).toEqual(expect.arrayContaining(['reload', 'toggleDevTools']));
  });

  it('opens the help, checks the updates and shows the about box in the main process', () => {
    const d = deps();
    const template = buildMenuTemplate(state(), d);
    click(find(template, 'Aide de Carto'));
    click(find(template, 'Vérifier les mises à jour…'));
    click(find(template, 'À propos de Carto'));
    expect(d.openHelp).toHaveBeenCalled();
    expect(d.checkForUpdates).toHaveBeenCalled();
    expect(d.showAbout).toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });
});

describe('buildMenuTemplate help', () => {
  it('opens the help, and its news section', () => {
    const openHelp = vi.fn();
    const template = buildMenuTemplate(state(), deps({ openHelp }));
    click(find(template, 'Aide de Carto'));
    click(find(template, 'Nouveautés'));
    expect(openHelp.mock.calls).toEqual([[], ['nouveautes']]);
  });
});

describe('buildMenuTemplate options', () => {
  it('ticks the display options and the offline mode from the state', () => {
    const template = buildMenuTemplate(state({ offlineMode: true, showPOI: false, showCompass: true, showHouseNumbers: false }), deps());
    expect(find(template, 'Mode hors-ligne')).toMatchObject({ type: 'checkbox', checked: true });
    expect(find(template, 'Icônes POI')).toMatchObject({ type: 'checkbox', checked: false });
    expect(find(template, 'Boussole')).toMatchObject({ type: 'checkbox', checked: true });
    expect(find(template, 'Numéros des bâtiments')).toMatchObject({ type: 'checkbox', checked: false });
  });

  it('offers to delete a custom style only', () => {
    expect(find(buildMenuTemplate(state(), deps()), 'Supprimer le style').enabled).toBe(false);
    expect(find(buildMenuTemplate(state({ canDeleteStyle: true }), deps()), 'Supprimer le style').enabled).toBe(true);
  });
});

describe('parseMenuState', () => {
  it('keeps a well-formed state, without unknown fields', () => {
    expect(parseMenuState({ ...state({ hasZones: true }), extra: 'x' })).toEqual(state({ hasZones: true }));
  });

  it('keeps the part one component sends', () => {
    expect(parseMenuState({ offlineMode: true, extra: 'x' })).toEqual({ offlineMode: true });
  });

  it('refuses anything else', () => {
    expect(parseMenuState(null)).toBeNull();
    expect(parseMenuState('hasZones')).toBeNull();
    expect(parseMenuState({ ...state(), busy: 'yes' })).toBeNull();
    expect(parseMenuState({ hasZones: true, showPOI: 1 })).toBeNull();
  });
});

describe('buildMenuTemplate on macOS', () => {
  const mac = (overrides: Partial<MenuDeps> = {}) => buildMenuTemplate(state(), deps({ platform: 'darwin', ...overrides }));
  const labels = (menu: MenuItemConstructorOptions | undefined) =>
    ((menu?.submenu as MenuItemConstructorOptions[]) ?? []).map(item => item.label ?? item.type);

  it('starts with the application menu, and has a window menu before the help', () => {
    expect(mac().map(menu => menu.label)).toEqual(['Carto', 'Fichier', 'Édition', 'Zones', 'Style', 'Affichage', 'Fenêtre', 'Aide']);
  });

  it('puts about, updates, services, hiding and quitting in the application menu', () => {
    const appMenu = mac()[0];
    expect(labels(appMenu)).toEqual([
      'À propos de Carto', 'separator', 'Vérifier les mises à jour…', 'separator', 'Services', 'separator',
      'Masquer Carto', 'Masquer les autres', 'Tout afficher', 'separator', 'Quitter Carto',
    ]);
    const roles = items([appMenu]).map(item => item.role).filter(Boolean);
    expect(roles).toEqual(['services', 'hide', 'hideOthers', 'unhide', 'quit']);
  });

  it('runs about and updates in the main process', () => {
    const d = deps({ platform: 'darwin' });
    const template = buildMenuTemplate(state(), d);
    click(find(template, 'À propos de Carto'));
    click(find(template, 'Vérifier les mises à jour…'));
    expect(d.showAbout).toHaveBeenCalled();
    expect(d.checkForUpdates).toHaveBeenCalled();
  });

  it('leaves quitting, about and updates out of the other menus', () => {
    const [, file, , , , , , help] = mac();
    expect(labels(file)).not.toContain('Quitter');
    expect(labels(file)[labels(file).length - 1]).not.toBe('separator');
    expect(labels(help)).toEqual(['Aide de Carto', 'Nouveautés']);
    expect(help.role).toBe('help');
  });

  it('has the standard window commands', () => {
    const windowMenu = mac()[6];
    expect(windowMenu.role).toBe('windowMenu');
    expect(items([windowMenu]).map(item => item.role).filter(Boolean)).toEqual(['windowMenu', 'minimize', 'zoom', 'front']);
  });

  it('opens the help with Cmd+?', () => {
    expect(find(mac(), 'Aide de Carto').accelerator).toBe('Cmd+?');
  });

  it('keeps the other platforms as they are', () => {
    const template = buildMenuTemplate(state(), deps({ platform: 'win32' }));
    expect(template.map(menu => menu.label)).toEqual(['Fichier', 'Édition', 'Zones', 'Style', 'Affichage', 'Aide']);
    expect(find(template, 'Aide de Carto').accelerator).toBe('F1');
  });

  it('opens the MCP configuration in the window', () => {
    const send = vi.fn();
    click(find(buildMenuTemplate(state(), deps({ send })), 'Configuration MCP…'));
    expect(send).toHaveBeenCalledWith('mcp-config');
  });

  it('turns the AI control (MCP) on and off and renews its token', () => {
    const mcp = { enabled: true, toggle: vi.fn(), tunnel: true, toggleTunnel: vi.fn(), regenerateToken: vi.fn(), chooseOutputDir: vi.fn() };
    const template = buildMenuTemplate(state(), deps({ mcp }));
    const toggle = find(template, 'Pilotage par IA (MCP)');
    expect(toggle).toMatchObject({ type: 'checkbox', checked: true });
    click(toggle);
    click(find(template, 'Régénérer le jeton MCP…'));
    click(find(template, 'Dossier des exports IA…'));
    expect(mcp.chooseOutputDir).toHaveBeenCalledOnce();
    const tunnel = find(template, 'Accès par tunnel (ChatGPT web)…');
    expect(tunnel).toMatchObject({ type: 'checkbox', checked: true, enabled: true });
    click(tunnel);
    expect(mcp.toggleTunnel).toHaveBeenCalledOnce();
    // Only with the HTTP server on
    expect(find(buildMenuTemplate(state(), deps()), 'Accès par tunnel (ChatGPT web)…').enabled).toBe(false);
    expect(mcp.toggle).toHaveBeenCalledOnce();
    expect(mcp.regenerateToken).toHaveBeenCalledOnce();
    expect(find(buildMenuTemplate(state(), deps()), 'Pilotage par IA (MCP)').checked).toBe(false);
  });
});
