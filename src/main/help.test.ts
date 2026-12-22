import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import * as path from 'path';
import type { MenuItemConstructorOptions } from 'electron';
import { buildMenuTemplate } from './appMenu';
import { INITIAL_MENU_STATE } from './menuActions';
import { OVERPASS_SERVERS } from '../renderer/utils/osmData';

const html = readFileSync(path.join(__dirname, '../help/aide.html'), 'utf-8');
const doc = new DOMParser().parseFromString(html, 'text/html');
const text = (doc.body.textContent ?? '').replace(/\s+/g, ' ');

const items = (template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  template.flatMap(item => [item, ...items((item.submenu as MenuItemConstructorOptions[] | undefined) ?? [])]);
const menu = items(buildMenuTemplate(INITIAL_MENU_STATE, {
  isPackaged: true, platform: 'linux', send: () => {}, openHelp: () => {}, checkForUpdates: () => {}, showAbout: () => {},
  mcp: { enabled: false, toggle: () => {}, tunnel: false, toggleTunnel: () => {}, regenerateToken: () => {}, chooseOutputDir: () => {} },
}));

describe('help page', () => {
  it('is a French HTML page with a title and a table of contents leading to its sections', () => {
    expect(doc.documentElement.lang).toBe('fr');
    expect(doc.title).toBe('Aide de Carto');
    const links = Array.from(doc.querySelectorAll('nav a[href^="#"]'));
    expect(links.length).toBeGreaterThan(5);
    for (const link of links) {
      expect(doc.getElementById(link.getAttribute('href')!.slice(1)), link.getAttribute('href')!).not.toBeNull();
    }
  });

  it('documents every command of the menu', () => {
    const commands = menu.filter(item => item.click).map(item => item.label!);
    expect(commands.length).toBeGreaterThan(10);
    for (const label of commands) expect(text, label).toContain(label);
  });

  it('documents every shortcut of the menu', () => {
    for (const item of menu.filter(candidate => candidate.accelerator)) {
      expect(text, item.accelerator as string).toContain((item.accelerator as string).replace('CmdOrCtrl', 'Ctrl'));
    }
  });

  it('documents the application menu and the help shortcut of macOS', () => {
    for (const label of ['Masquer Carto', 'Quitter Carto', 'Cmd+?']) expect(text, label).toContain(label);
  });

  it('tells which services receive data', () => {
    const privacy = doc.getElementById('confidentialite')?.textContent ?? '';
    for (const server of [...OVERPASS_SERVERS, 'https://nominatim.openstreetmap.org', 'https://geo.api.gouv.fr']) {
      expect(privacy).toContain(new URL(server).hostname);
    }
  });

  it('loads nothing from the network: the help works offline', () => {
    expect(doc.querySelectorAll('script[src], link[rel="stylesheet"][href^="http"], img[src^="http"]')).toHaveLength(0);
  });
});
