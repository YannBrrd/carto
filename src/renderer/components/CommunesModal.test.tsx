import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import type { CommuneEntry } from '../../main/communeInfo';
import { CommunesModal } from './CommunesModal';
import { downloadRetry } from '../utils/localCommunes';

const sartrouville: CommuneEntry = {
  id: 'r75022', name: 'Sartrouville', bbox: { south: 48.917, west: 2.138, north: 48.958, east: 2.21 },
  dataDate: '2026-12-20T16:20:12Z', savedAt: '2026-12-20T17:00:00.000Z', bytes: 4_904_396, elements: 328590,
};
const found = [{
  place_id: 7, display_name: '78600, Maisons-Laffitte, Yvelines, France', lat: '48.94', lon: '2.14',
  osm_type: 'relation', osm_id: 10570969, boundingbox: ['48.906', '48.965', '2.104', '2.178'],
}];

describe('CommunesModal', () => {
  let list: CommuneEntry[];
  let save: ReturnType<typeof vi.fn>;
  let setPreference: ReturnType<typeof vi.fn>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    list = [sartrouville];
    save = vi.fn(async (info: any, json: string) => {
      const entry = { ...info, savedAt: '2027-01-05T08:00:00.000Z', bytes: json.length };
      list = [...list.filter(other => other.id !== info.id), entry];
      return entry;
    });
    setPreference = vi.fn(async () => ({ success: true }));
    (window as any).electronAPI = { getPreference: async () => 45, setPreference, communes: {
      list: async () => list, save, read: async () => null,
      remove: async (id: string) => { list = list.filter(entry => entry.id !== id); },
    } };
    fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes('nominatim') ? found : { osm3s: { timestamp_osm_base: '2027-01-05T07:00:00Z' }, elements: [] }
    )));
    vi.stubGlobal('fetch', fetchMock);
    downloadRetry.waitsMs = [];
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('lists the communes on disk with the date of their data and their size', async () => {
    render(<CommunesModal onClose={() => {}} />);
    const row = (await screen.findByText('Sartrouville')).closest('tr')!;
    expect(row.textContent).toContain('20/12/2026');
    expect(row.textContent).toContain('4,9 Mo');
  });

  it('shows the age that warns at startup and saves a new one, whole numbers only', async () => {
    render(<CommunesModal onClose={() => {}} />);
    const field = await screen.findByDisplayValue('45');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.change(field, { target: { value: '7' } });
    expect(setPreference.mock.calls).toEqual([['communeMaxAgeDays', 7]]);
  });

  it('says when the server that answered was late by more than a month', async () => {
    list = [{ ...sartrouville, dataDate: '2026-07-24T10:00:00Z' }];
    render(<CommunesModal onClose={() => {}} />);
    expect((await screen.findByText('Sartrouville')).closest('tr')!.textContent).toContain('24/07/2026 (serveur en retard)');
  });

  it('searches a postal code in France, downloads the place chosen and lists it', async () => {
    render(<CommunesModal onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Commune ou code postal à chercher'), { target: { value: '78600' } });
    fireEvent.click(screen.getByText('Chercher'));
    fireEvent.click(await screen.findByRole('option', { name: '78600, Maisons-Laffitte, Yvelines, France' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    await screen.findByText('78600 Maisons-Laffitte');
    expect(fetchMock.mock.calls[0][0]).toContain('postalcode=78600&countrycodes=fr');
    expect(save.mock.calls[0][0]).toMatchObject({ id: 'r10570969', name: '78600 Maisons-Laffitte', dataDate: '2027-01-05T07:00:00Z' });
  });

  it('refreshes a commune: its data is downloaded again for the same bounds', async () => {
    render(<CommunesModal onClose={() => {}} />);
    fireEvent.click(await screen.findByLabelText('Actualiser Sartrouville'));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ id: 'r75022', bbox: sartrouville.bbox });
    expect((await screen.findByText('Sartrouville')).closest('tr')!.textContent).toContain('05/01/2027');
  });

  it('takes several downloads at once and shows the ones waiting', async () => {
    const answers: (() => void)[] = [];
    fetchMock.mockImplementation((url: string) => url.includes('nominatim')
      ? Promise.resolve(new Response(JSON.stringify(found)))
      : new Promise<Response>(resolve => { answers.push(() => resolve(new Response(JSON.stringify({ elements: [] })))); }));
    render(<CommunesModal onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Commune ou code postal à chercher'), { target: { value: 'Yvelines' } });
    fireEvent.click(screen.getByText('Chercher'));
    fireEvent.click(await screen.findByRole('option', { name: '78600, Maisons-Laffitte, Yvelines, France' }));
    fireEvent.click(screen.getByLabelText('Actualiser Sartrouville'));
    expect((await screen.findByRole('status')).textContent).toContain('Téléchargement de 78600 Maisons-Laffitte… (quelques minutes si les serveurs sont occupés), puis 1 en attente');
    await waitFor(() => expect(answers).toHaveLength(1));
    answers[0]();
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1]();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('suggests communes while typing and downloads the one chosen, named after the commune', async () => {
    const geo = [{ nom: 'Houilles', code: '78311', codesPostaux: ['78800'],
      bbox: { coordinates: [[[2.17, 48.915], [2.2, 48.915], [2.2, 48.935], [2.17, 48.935], [2.17, 48.915]]] } }];
    fetchMock.mockImplementation(async (url: string) => new Response(JSON.stringify(
      url.includes('geo.api.gouv.fr') ? geo : { osm3s: { timestamp_osm_base: '2027-01-05T07:00:00Z' }, elements: [] })));
    render(<CommunesModal onClose={() => {}} />);
    const field = screen.getByLabelText('Commune ou code postal à chercher');
    fireEvent.change(field, { target: { value: 'ho' } });
    fireEvent.change(field, { target: { value: 'houil' } });
    const option = await screen.findByRole('option', { name: 'Houilles, 78800' });
    expect(option.textContent).toBe('Houilles78800Télécharger');
    // One request for the text the pause ended on, none for Nominatim
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([expect.stringContaining('geo.api.gouv.fr/communes?nom=houil&')]);
    // With the keyboard: the arrow goes on the first row, Enter takes it
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(option.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0]).toMatchObject({ id: 'c78311', name: 'Houilles' });
    expect((field as HTMLInputElement).value).toBe('');
  });

  it('keeps the results of a search when a suggestion was still waiting', async () => {
    render(<CommunesModal onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Commune ou code postal à chercher'), { target: { value: '78600' } });
    fireEvent.click(screen.getByText('Chercher'));
    expect(await screen.findByRole('option', { name: '78600, Maisons-Laffitte, Yvelines, France' })).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(screen.getByRole('option', { name: '78600, Maisons-Laffitte, Yvelines, France' })).toBeTruthy();
    expect(fetchMock.mock.calls.some(call => String(call[0]).includes('geo.api'))).toBe(false);
  });

  it('closes the list with Escape or when the field loses the focus, the window staying open', async () => {
    const onClose = vi.fn();
    render(<CommunesModal onClose={onClose} />);
    const field = screen.getByLabelText('Commune ou code postal à chercher');
    for (const close of [() => fireEvent.keyDown(field, { key: 'Escape' }), () => fireEvent.blur(field)]) {
      fireEvent.change(field, { target: { value: '78600' } });
      fireEvent.click(screen.getByText('Chercher'));
      await screen.findByRole('listbox');
      close();
      expect(screen.queryByRole('listbox')).toBeNull();
    }
    expect(onClose).not.toHaveBeenCalled();
  });

  it('removes a commune after confirmation only', async () => {
    // Asked in the row, never with window.confirm: it leaves the text fields without keyboard in Electron
    const confirm = vi.spyOn(window, 'confirm');
    render(<CommunesModal onClose={() => {}} />);
    fireEvent.click(await screen.findByLabelText('Supprimer Sartrouville'));
    fireEvent.click(screen.getByLabelText('Garder Sartrouville'));
    expect(screen.getByText('Sartrouville')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Supprimer Sartrouville'));
    fireEvent.click(screen.getByLabelText('Confirmer la suppression de Sartrouville'));
    await screen.findByText('Aucune pour l’instant.');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('shows why a download failed', async () => {
    fetchMock.mockImplementation(async () => new Response('busy', { status: 504 }));
    render(<CommunesModal onClose={() => {}} />);
    fireEvent.click(await screen.findByLabelText('Actualiser Sartrouville'));
    expect((await screen.findByRole('alert', {}, { timeout: 4000 })).textContent).toContain('surchargés');
  });
});
