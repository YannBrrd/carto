import React from 'react';
import { describe, it, expect, afterEach, beforeAll, vi } from 'vitest';
import { render, act, cleanup, fireEvent } from '@testing-library/react';
import L from 'leaflet';
import MapEditor from './MapEditor';
import { MAPS_STYLE } from '../presets/defaultPresets';
import { ColorEditMode, MultiZoneState } from '../types';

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

afterEach(cleanup);

const zone = {
  id: 'z1',
  type: 'Polygon' as const,
  coordinates: [[48.857, 2.350], [48.857, 2.356], [48.855, 2.356], [48.855, 2.350]],
  bounds: L.latLngBounds([48.855, 2.350], [48.857, 2.356]),
};
const multiZoneState: MultiZoneState = { zones: [zone], activeZoneId: 'z1', contextBounds: null, contextBoundsLocked: false };
const noop = () => {};

function editor(colorEditMode: ColorEditMode, isPreviewMode = false, onReplaceZones: (zones: any[]) => void = noop,
  state: MultiZoneState = multiZoneState, onUpdateZone: (zoneId: string, updates: any) => void = noop) {
  return (
    <MapEditor
      renderStyle={MAPS_STYLE} previewStyle={MAPS_STYLE} isPreviewMode={isPreviewMode} multiZoneState={state}
      onReplaceZones={onReplaceZones}
      onAddZone={noop} onUpdateZone={onUpdateZone} onDeleteZone={noop} onSetActiveZone={noop} onUpdateContextBounds={noop}
      onClearAllZones={noop} colorOverrides={{ overrides: {} }} colorEditMode={colorEditMode} onApplyColorOverride={noop}
    />
  );
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });

describe('MapEditor zones during click recoloring', () => {
  it('keep letting clicks through to the map features after the style editor is opened and closed', async () => {
    const clickMode: ColorEditMode = { active: true, selectedColor: '#ff0000', selectedCategory: 'building', selectionMode: 'click' };
    const { rerender, container } = render(editor({ ...clickMode, active: false }));
    await settle();
    rerender(editor(clickMode));
    await settle();
    const zonePath = () => container.querySelector('path[stroke="#3b82f6"]') as SVGPathElement;
    expect(zonePath().style.pointerEvents).toBe('none');

    rerender(editor(clickMode, true));
    await settle();
    rerender(editor(clickMode, false));
    await settle();
    expect(zonePath().style.pointerEvents).toBe('none');
  });
});

describe('MapEditor CARTO basemap key', () => {
  afterEach(() => {
    delete (window as any).electronAPI;
  });

  function stubPreferences(saved: Record<string, unknown>) {
    const setPreference = vi.fn(async () => ({ success: true }));
    (window as any).electronAPI = {
      getPreference: async (key: string) => (key in saved ? saved[key] : null),
      setPreference,
    };
    return setPreference;
  }

  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };

  it('asks for the key in the tools panel and saves it in the preferences', async () => {
    const setPreference = stubPreferences({});
    const { getByLabelText, getByRole, findByText } = render(editor(idle));
    await settle();
    fireEvent.change(getByLabelText('Clé API CARTO'), { target: { value: 'abc123' } });
    fireEvent.click(getByRole('button', { name: 'Enregistrer' }));
    expect(setPreference).toHaveBeenCalledWith('cartoApiKey', 'abc123');
    expect(await findByText('Fond de carte CARTO : clé enregistrée')).toBeTruthy();
  });

  it('does not ask again once a key is saved', async () => {
    stubPreferences({ cartoApiKey: 'abc123' });
    const { queryByLabelText, findByText } = render(editor(idle));
    expect(await findByText('Fond de carte CARTO : clé enregistrée')).toBeTruthy();
    expect(queryByLabelText('Clé API CARTO')).toBeNull();
  });
});

describe('MapEditor KML alongside the map export', () => {
  afterEach(() => {
    delete (window as any).electronAPI;
  });

  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };

  it('saves the option with the export options', async () => {
    const setPreference = vi.fn(async () => ({ success: true }));
    (window as any).electronAPI = { getPreference: async () => null, setPreference };
    const { getByLabelText } = render(editor(idle));
    await settle();
    const checkbox = getByLabelText('Joindre le KML des zones') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(setPreference).toHaveBeenCalledWith('exportOptions', expect.objectContaining({ kmlAlongside: true }));
  });

  it('is not offered for the KML format itself', async () => {
    (window as any).electronAPI = { getPreference: async () => null, setPreference: async () => ({ success: true }) };
    const { getByDisplayValue, queryByLabelText } = render(editor(idle));
    await settle();
    fireEvent.change(getByDisplayValue('PNG'), { target: { value: 'kml' } });
    expect(queryByLabelText('Joindre le KML des zones')).toBeNull();
  });
});

describe('MapEditor KML import', () => {
  afterEach(() => {
    delete (window as any).electronAPI;
    vi.restoreAllMocks();
  });

  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };
  const KML = `<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><Polygon><outerBoundaryIs><LinearRing>
    <coordinates>2.35,48.85 2.36,48.85 2.36,48.86 2.35,48.85</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>`;

  let menu: (action: string) => void = noop;
  function stubFile(result: object) {
    (window as any).electronAPI = {
      getPreference: async () => null,
      setPreference: async () => ({ success: true }),
      openKmlFile: async () => result,
      setMenuState: noop,
      onMenuAction: (callback: (action: string) => void) => { menu = callback; return noop; },
    };
  }

  async function openKml(onReplaceZones: (zones: any[]) => void) {
    const view = render(editor(idle, false, onReplaceZones));
    await settle();
    act(() => menu('open-kml'));
    await settle();
    return view;
  }

  it('is a menu command, not a button of the tools panel', async () => {
    stubFile({ success: false });
    const { queryByText } = render(editor(idle));
    await settle();
    expect(queryByText('Ouvrir un KML')).toBeNull();
  });

  it('replaces the zones with the polygons of the file, once the user confirms', async () => {
    stubFile({ success: true, content: KML, fileName: 'secteur.kml' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onReplaceZones = vi.fn();
    const { getByText } = await openKml(onReplaceZones);
    expect(confirm).toHaveBeenCalled();
    expect(onReplaceZones).toHaveBeenCalledTimes(1);
    expect(onReplaceZones.mock.calls[0][0][0].coordinates).toEqual([[48.85, 2.35], [48.85, 2.36], [48.86, 2.36]]);
    expect(getByText(/1 zone importée depuis secteur\.kml/)).toBeTruthy();
  });

  it('keeps the current zones when the user declines', async () => {
    stubFile({ success: true, content: KML, fileName: 'secteur.kml' });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onReplaceZones = vi.fn();
    await openKml(onReplaceZones);
    expect(onReplaceZones).not.toHaveBeenCalled();
  });

  it('keeps the current zones and says why when the file is rejected', async () => {
    stubFile({ success: true, content: '<kml xmlns="http://www.opengis.net/kml/2.2"/>', fileName: 'vide.kml' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onReplaceZones = vi.fn();
    const { getByText } = await openKml(onReplaceZones);
    expect(onReplaceZones).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(getByText(/Erreur.*vide\.kml.*Aucun polygone/)).toBeTruthy();
  });

  it('does nothing when the dialog is cancelled', async () => {
    stubFile({ success: false });
    const onReplaceZones = vi.fn();
    await openKml(onReplaceZones);
    expect(onReplaceZones).not.toHaveBeenCalled();
  });
});

describe('MapEditor outline simplification', () => {
  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };

  it('drops the points of the selected zone that the eye cannot tell from its outline', async () => {
    // The zone of the other tests, with 20 points along its south side, one micro-degree off the line
    const south = Array.from({ length: 20 }, (_, i) => [48.855 + (i % 2) * 1e-6, 2.356 - (i + 1) * 0.0003 * 0.95]);
    const detailed = { ...zone, coordinates: [[48.857, 2.350], [48.857, 2.356], [48.855, 2.356], ...south, [48.855, 2.350]] };
    const onUpdateZone = vi.fn();
    const { getByText } = render(editor(idle, false, noop, { ...multiZoneState, zones: [detailed] }, onUpdateZone));
    await settle();
    fireEvent.click(getByText('Simplifier le contour'));
    expect(onUpdateZone).toHaveBeenCalledWith('z1', expect.objectContaining({
      coordinates: [[48.857, 2.350], [48.857, 2.356], [48.855, 2.356], [48.855, 2.350]],
    }));
    expect(getByText(/24 → 4 points/)).toBeTruthy();
  });
});

describe('MapEditor undo of the outline simplification', () => {
  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };
  const south = Array.from({ length: 20 }, (_, i) => [48.855 + (i % 2) * 1e-6, 2.356 - (i + 1) * 0.0003 * 0.95]);
  const detailed = { ...zone, coordinates: [[48.857, 2.350], [48.857, 2.356], [48.855, 2.356], ...south, [48.855, 2.350]] };

  // The zone state of App: updates are applied, and the test can edit the zone itself
  let editZone: (coordinates: number[][]) => void = noop;
  function Harness() {
    const [state, setState] = React.useState<MultiZoneState>({ ...multiZoneState, zones: [detailed] });
    const update = (zoneId: string, updates: any) =>
      setState(prev => ({ ...prev, zones: prev.zones.map(z => (z.id === zoneId ? { ...z, ...updates } : z)) }));
    editZone = coordinates => update('z1', { coordinates });
    return editor(idle, false, noop, state, update);
  }

  it('gives back the points the simplification dropped', async () => {
    const { getByText, queryByText } = render(<Harness />);
    await settle();
    expect(queryByText('Annuler la simplification')).toBeNull();
    fireEvent.click(getByText('Simplifier le contour'));
    await settle();
    fireEvent.click(getByText('Annuler la simplification'));
    await settle();
    expect(getByText(/24 points rétablis/)).toBeTruthy();
    expect(queryByText('Annuler la simplification')).toBeNull();
    // Simplifying again proves the 24 points are back
    fireEvent.click(getByText('Simplifier le contour'));
    expect(getByText(/24 → 4 points/)).toBeTruthy();
  });

  it('is no longer offered once the zone is edited, which the undo would revert', async () => {
    const { getByText, queryByText } = render(<Harness />);
    await settle();
    fireEvent.click(getByText('Simplifier le contour'));
    await settle();
    expect(getByText('Annuler la simplification')).toBeTruthy();
    act(() => editZone([[48.857, 2.350], [48.857, 2.356], [48.855, 2.356], [48.854, 2.353], [48.855, 2.350]]));
    await settle();
    expect(queryByText('Annuler la simplification')).toBeNull();
  });
});

describe('MapEditor application menu', () => {
  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };
  afterEach(() => {
    delete (window as any).electronAPI;
  });

  function stubMenu(extra: object = {}) {
    let menu: (action: string) => void = noop;
    const setMenuState = vi.fn();
    const setPreference = vi.fn(async () => ({ success: true }));
    (window as any).electronAPI = {
      getPreference: async () => null, setPreference, setMenuState,
      onMenuAction: (callback: (action: string) => void) => { menu = callback; return noop; },
      ...extra,
    };
    return { send: (action: string) => act(() => menu(action)), setMenuState, setPreference };
  }

  it('tells the menu what can be done', async () => {
    const { setMenuState } = stubMenu();
    render(editor(idle));
    await settle();
    expect(setMenuState).toHaveBeenLastCalledWith({
      hasZones: true, canAddZone: true, hasActiveZone: true, canUndoSimplification: false, busy: false,
      showPOI: true, showCompass: true, showHouseNumbers: true,
    });
  });

  it('switches the display options from the menu, which the panel no longer shows', async () => {
    const { send, setMenuState, setPreference } = stubMenu();
    const { queryByText } = render(editor(idle));
    await settle();
    for (const label of ['Afficher les icônes POI', 'Afficher la boussole', 'Effacer tout']) {
      expect(queryByText(label)).toBeNull();
    }
    send('toggle-poi');
    send('toggle-compass');
    await settle();
    expect(setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ showPOI: false, showCompass: false }));
    expect(setPreference).toHaveBeenCalledWith('showPOI', false);
  });

  it('exports in the format of the menu item, which becomes the format of the panel', async () => {
    const saveKml = vi.fn(async () => ({ success: true, path: '/tmp/zones.kml' }));
    const { send, setPreference } = stubMenu({ saveKml });
    const { getByDisplayValue } = render(editor(idle));
    await settle();
    send('export-kml');
    await settle();
    expect(saveKml).toHaveBeenCalledTimes(1);
    expect(setPreference).toHaveBeenCalledWith('exportFormat', 'kml');
    expect(getByDisplayValue('KML (zones)')).toBeTruthy();
  });

  it('opens the batch export from the menu only', async () => {
    const { send } = stubMenu({ batch: { loadProfile: () => new Promise(() => {}) } });
    const { queryByText, findByText } = render(editor(idle));
    await settle();
    expect(queryByText('Export par lot…')).toBeNull();
    send('batch-export');
    expect(await findByText('Export par lot')).toBeTruthy();
  });

  it('opens the batch export even when the tools panel is minimized', async () => {
    const { send } = stubMenu({ batch: { loadProfile: () => new Promise(() => {}) } });
    const { getByTitle, findByText } = render(editor(idle));
    await settle();
    fireEvent.click(getByTitle('Réduire'));
    send('batch-export');
    expect(await findByText('Export par lot')).toBeTruthy();
  });

  it('simplifies the selected zone from the menu', async () => {
    const { send } = stubMenu();
    const south = Array.from({ length: 20 }, (_, i) => [48.855 + (i % 2) * 1e-6, 2.356 - (i + 1) * 0.0003 * 0.95]);
    const detailed = { ...zone, coordinates: [[48.857, 2.350], [48.857, 2.356], [48.855, 2.356], ...south, [48.855, 2.350]] };
    const onUpdateZone = vi.fn();
    render(editor(idle, false, noop, { ...multiZoneState, zones: [detailed] }, onUpdateZone));
    await settle();
    send('simplify-zone');
    expect(onUpdateZone).toHaveBeenCalledWith('z1', expect.objectContaining({ coordinates: expect.any(Array) }));
    expect(onUpdateZone.mock.calls[0][1].coordinates).toHaveLength(4);
  });
});

describe('MapEditor warning about old offline communes', () => {
  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
  const commune = (id: string, name: string, age: number) =>
    ({ id, name, bbox: { south: 48.9, west: 2.1, north: 48.95, east: 2.2 }, dataDate: daysAgo(age), savedAt: daysAgo(age), bytes: 1000, elements: 10 });

  afterEach(() => {
    delete (window as any).electronAPI;
  });

  function stub(list: unknown[], maxAge: number | null) {
    (window as any).electronAPI = {
      getPreference: async (key: string) => (key === 'communeMaxAgeDays' ? maxAge : null),
      setPreference: async () => ({ success: true }),
      communes: { list: async () => list, save: async () => list, read: async () => '{"elements":[]}', remove: async () => [] },
    };
  }

  it('names at startup the communes whose data is older than the age of the preferences', async () => {
    stub([commune('r1', 'Sartrouville', 40), commune('r2', 'Maisons-Laffitte', 3)], null);
    const { findByText } = render(editor(idle));
    expect(await findByText(/Les données hors-ligne de Sartrouville\s+ont plus de 30 jours\./)).toBeTruthy();
  });

  it('counts the communes beyond two', async () => {
    stub([commune('r1', 'Sartrouville', 40), commune('r2', 'Maisons-Laffitte', 12), commune('r3', 'Houilles', 20)], 10);
    const { findByText } = render(editor(idle));
    expect(await findByText(/Les données hors-ligne de Sartrouville et 2 autres communes\s+ont plus de 10 jours\./)).toBeTruthy();
  });

  it('says nothing when the data is recent, or when the age is 0', async () => {
    stub([commune('r1', 'Sartrouville', 3)], 30);
    const recent = render(editor(idle));
    await settle();
    expect(recent.queryByText(/Les données hors-ligne/)).toBeNull();
    recent.unmount();
    stub([commune('r1', 'Sartrouville', 400)], 0);
    const never = render(editor(idle));
    await settle();
    expect(never.queryByText(/Les données hors-ligne/)).toBeNull();
  });

  it('opens the list of communes from the warning, which then goes', async () => {
    stub([commune('r1', 'Sartrouville', 40)], 30);
    const { findByText, getByText, queryByText } = render(editor(idle));
    await findByText(/Les données hors-ligne/);
    fireEvent.click(getByText('Actualiser…'));
    expect(await findByText('Communes téléchargées')).toBeTruthy();
    expect(queryByText(/Les données hors-ligne/)).toBeNull();
  });

  it('is closed without opening anything', async () => {
    stub([commune('r1', 'Sartrouville', 40)], 30);
    const { findByText, getByLabelText, queryByText } = render(editor(idle));
    await findByText(/Les données hors-ligne/);
    fireEvent.click(getByLabelText("Fermer l'avertissement"));
    expect(queryByText(/Les données hors-ligne/)).toBeNull();
    expect(queryByText('Communes téléchargées')).toBeNull();
  });
});

describe('MapEditor drawing cancel', () => {
  const idle: ColorEditMode = { active: false, selectedColor: '#ff0000', selectedCategory: null, selectionMode: 'click' };

  it('cancels the zone being drawn with Escape, without clearing the other zones', async () => {
    const onClearAllZones = vi.fn();
    const { getByText, findByText } = render(
      <MapEditor
        renderStyle={MAPS_STYLE} previewStyle={MAPS_STYLE} isPreviewMode={false} multiZoneState={multiZoneState}
        onReplaceZones={noop} onAddZone={noop} onUpdateZone={noop} onDeleteZone={noop} onSetActiveZone={noop} onUpdateContextBounds={noop}
        onClearAllZones={onClearAllZones} colorOverrides={{ overrides: {} }} colorEditMode={idle} onApplyColorOverride={noop}
      />,
    );
    await settle();
    fireEvent.click(getByText('Nouvelle zone (1/5)'));
    expect(getByText('Dessiner...')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await findByText('Nouvelle zone (1/5)')).toBeTruthy();
    expect(getByText('Dessin annulé.')).toBeTruthy();
    expect(onClearAllZones).not.toHaveBeenCalled();
  });
});
