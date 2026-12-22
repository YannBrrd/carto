import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import App from './App';

// jsdom has no canvas: the overlay draws on a context that accepts every call.
// OSM data is never fetched: the tests stay offline
beforeAll(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  const noop = () => {};
  (HTMLCanvasElement.prototype as any).getContext = function getContext() {
    return new Proxy({}, {
      get: (target: any, key) => (key in target ? target[key] : noop),
      set: (target: any, key, value) => { target[key] = value; return true; },
    });
  };
});

afterEach(() => {
  cleanup();
  delete (window as any).electronAPI;
});

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });

function stubElectron(update?: { version: string; releaseNotes?: string }) {
  const listeners = new Set<(action: string) => void>();
  const noUnsubscribe = () => () => {};
  const onUpdateAvailable = (callback: (info: object) => void) => { if (update) setTimeout(() => callback(update)); return () => {}; };
  const openOsmFile = vi.fn(async () => ({ success: false }));
  const setMenuState = vi.fn();
  (window as any).electronAPI = {
    getPreference: async () => null,
    setPreference: async () => ({ success: true }),
    setMenuState,
    onMenuAction: (callback: (action: string) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
    onUpdateAvailable, onUpdateNotAvailable: noUnsubscribe, onUpdateDownloadProgress: noUnsubscribe,
    onUpdateDownloaded: noUnsubscribe, onUpdateError: noUnsubscribe,
    openOsmFile,
  };
  return { send: (action: string) => act(() => listeners.forEach(listener => listener(action))), openOsmFile, setMenuState };
}

describe('App menu commands', () => {
  it('opens the style editor', async () => {
    const menu = stubElectron();
    const { queryByText, findByText } = render(<App />);
    await settle();
    expect(queryByText('Personnaliser le style')).toBeNull();
    menu.send('edit-style');
    expect(await findByText('Personnaliser le style')).toBeTruthy();
  });

  it('opens the rule editor', async () => {
    const menu = stubElectron();
    const { findByText } = render(<App />);
    await settle();
    menu.send('edit-rules');
    expect(await findByText('Éditeur de Règles')).toBeTruthy();
  });

  it('opens an OSM file for the offline mode', async () => {
    const menu = stubElectron();
    render(<App />);
    await settle();
    menu.send('open-osm');
    await settle();
    expect(menu.openOsmFile).toHaveBeenCalledTimes(1);
  });

  it('turns the offline mode on and off, the panel showing only while it is on', async () => {
    const menu = stubElectron();
    const { queryByText, findByText } = render(<App />);
    await settle();
    expect(queryByText('Mode hors-ligne')).toBeNull();
    menu.send('toggle-offline');
    expect(await findByText('Aucun fichier chargé')).toBeTruthy();
    expect(menu.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ offlineMode: true }));
    menu.send('toggle-offline');
    await settle();
    expect(queryByText('Aucun fichier chargé')).toBeNull();
  });

  it('saves the style under a name, and deletes custom styles only', async () => {
    const menu = stubElectron();
    const { queryByText, findByText } = render(<App />);
    await settle();
    for (const label of ['Modifier', 'Enregistrer sous...', 'Éditeur de Règles Avancé']) expect(queryByText(label)).toBeNull();
    expect(menu.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ canDeleteStyle: false }));
    menu.send('delete-style');
    await settle();
    expect(queryByText('Supprimer le style')).toBeNull();
    menu.send('save-style-as');
    expect(await findByText('Enregistrer le style')).toBeTruthy();
  });
});

describe('App update banner', () => {
  it('shows the notes of the new version on request', async () => {
    stubElectron({ version: '9.0.0', releaseNotes: 'Nouveautés\n• Menu Aide' });
    const { findByText, getByText, queryByText } = render(<App />);
    await settle();
    expect(await findByText('Nouvelle version disponible : 9.0.0')).toBeTruthy();
    expect(queryByText(/Menu Aide/)).toBeNull();
    act(() => getByText('Nouveautés').click());
    expect(getByText(/Menu Aide/)).toBeTruthy();
    act(() => getByText('Masquer les nouveautés').click());
    expect(queryByText(/Menu Aide/)).toBeNull();
  });

  it('gives the download back when the new version opens in the browser (macOS)', async () => {
    stubElectron({ version: '9.0.0' });
    (window as any).electronAPI.downloadUpdate = vi.fn(async () => ({ success: true, openedInBrowser: true }));
    const { findByText, getByText, queryByText } = render(<App />);
    await settle();
    await findByText('Nouvelle version disponible : 9.0.0');
    await act(async () => getByText('Télécharger').click());
    expect(queryByText(/Téléchargement en cours/)).toBeNull();
    expect(getByText('Télécharger')).toBeTruthy();
  });

  it('offers no notes when the release has none', async () => {
    stubElectron({ version: '9.0.0', releaseNotes: '' });
    const { findByText, queryByText } = render(<App />);
    await settle();
    expect(await findByText('Nouvelle version disponible : 9.0.0')).toBeTruthy();
    expect(queryByText('Nouveautés')).toBeNull();
  });
});
