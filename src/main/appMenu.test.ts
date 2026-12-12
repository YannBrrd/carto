import { describe, it, expect, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate, MenuDeps } from './appMenu';
import { INITIAL_MENU_STATE, MENU_ACTIONS, MenuState, parseMenuState } from './menuActions';

const deps = (overrides: Partial<MenuDeps> = {}): MenuDeps => ({
  isPackaged: true, send: vi.fn(), openHelp: vi.fn(), checkForUpdates: vi.fn(), showAbout: vi.fn(), ...overrides,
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
    for (const label of ['SVG', 'PNG', 'JPEG', 'PDF géoréférencé', 'KML des zones', 'Simplifier le contour',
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

describe('parseMenuState', () => {
  it('keeps a well-formed state, without unknown fields', () => {
    expect(parseMenuState({ ...state({ hasZones: true }), extra: 'x' })).toEqual(state({ hasZones: true }));
  });

  it('refuses anything else', () => {
    expect(parseMenuState(null)).toBeNull();
    expect(parseMenuState('hasZones')).toBeNull();
    expect(parseMenuState({ ...state(), busy: 'yes' })).toBeNull();
    expect(parseMenuState({ hasZones: true })).toBeNull();
  });
});
