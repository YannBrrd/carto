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

function stubElectron() {
  const listeners = new Set<(action: string) => void>();
  const noUnsubscribe = () => () => {};
  const openOsmFile = vi.fn(async () => ({ success: false }));
  (window as any).electronAPI = {
    getPreference: async () => null,
    setPreference: async () => ({ success: true }),
    setMenuState: () => {},
    onMenuAction: (callback: (action: string) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
    onUpdateAvailable: noUnsubscribe, onUpdateNotAvailable: noUnsubscribe, onUpdateDownloadProgress: noUnsubscribe,
    onUpdateDownloaded: noUnsubscribe, onUpdateError: noUnsubscribe,
    openOsmFile,
  };
  return { send: (action: string) => act(() => listeners.forEach(listener => listener(action))), openOsmFile };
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
});
