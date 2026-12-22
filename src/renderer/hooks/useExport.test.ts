import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import L from 'leaflet';
import { useExport, ExportOptions } from './useExport';
import { MAPS_STYLE } from '../presets/defaultPresets';
import { MultiZoneState, Zone } from '../types';
import { fetchOSMData } from '../utils/osmData';

vi.mock('../utils/osmData', async importActual => ({
  ...await importActual<typeof import('../utils/osmData')>(),
  fetchOSMData: vi.fn(async () => ({ elements: [] })),
}));

const NORTH = 48.858;
const SOUTH = 48.854;
const WEST = 2.35;
const EAST = 2.356;

const zone: Zone = {
  id: 'z1',
  type: 'Polygon',
  coordinates: [[NORTH, WEST], [NORTH, EAST], [SOUTH, EAST], [SOUTH, WEST]],
  bounds: L.latLngBounds([SOUTH, WEST], [NORTH, EAST]),
};
const multiZoneState: MultiZoneState = { zones: [zone], activeZoneId: 'z1', contextBounds: null, contextBoundsLocked: false };

const map = {
  latLngToContainerPoint: (latLng: L.LatLng) => L.point((latLng.lng - WEST) * 100000, (NORTH - latLng.lat) * 100000),
} as unknown as L.Map;

const options: ExportOptions = {
  forceAllLabels: false,
  borderColor: '#3b82f6',
  exteriorOverlay: true,
  exteriorOverlayOpacity: 0.3,
  showPOI: false,
  showCompass: false,
  maxExportSizeEnabled: false,
  maxExportSizeKB: 500,
  minQualityPercent: 25,
  showHouseNumbers: true,
  kmlAlongside: false,
};

// 2 x 2 white JPEG: what the stubbed canvas encodes
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==';

// 1 x 1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const saved = { kml: vi.fn(), pdf: vi.fn(), svg: vi.fn(), kmlBeside: vi.fn(), png: vi.fn() };

beforeEach(() => {
  saved.kml.mockReset().mockResolvedValue({ success: true, path: '/tmp/zones.kml' });
  saved.pdf.mockReset().mockResolvedValue({ success: true, path: '/tmp/carte.pdf' });
  saved.svg.mockReset().mockResolvedValue({ success: true, path: '/tmp/carte.svg' });
  saved.kmlBeside.mockReset().mockResolvedValue({ success: true, path: '/tmp/carte.kml' });
  saved.png.mockReset().mockResolvedValue({ success: true, path: '/tmp/carte.png' });
  vi.mocked(fetchOSMData).mockClear();
  (window as any).electronAPI = {
    saveKml: saved.kml,
    savePdfBuffer: saved.pdf,
    saveSvg: saved.svg,
    saveKmlBeside: saved.kmlBeside,
    savePng: saved.png,
    getPreference: async () => null,
    setPreference: async () => ({ success: true }),
  };
  // jsdom neither loads images nor draws on canvases
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) { setTimeout(() => this.onload?.(), 0); }
  });
  URL.createObjectURL = () => 'blob:svg';
  URL.revokeObjectURL = () => {};
  (HTMLCanvasElement.prototype as any).getContext = () => new Proxy({}, { get: () => () => {} });
  (HTMLCanvasElement.prototype as any).toDataURL = (type?: string) => type === 'image/png' ? PNG : JPEG;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function exportAs(format: 'kml' | 'pdf' | 'svg' | 'png', exportOptions: ExportOptions = options, exportMap = map) {
  const setStatusMessage = vi.fn();
  const { result } = renderHook(() => useExport(exportMap, multiZoneState, MAPS_STYLE, exportOptions, undefined, false, setStatusMessage));
  act(() => result.current.setExportFormat(format));
  await act(async () => { await result.current.handleExport(); });
  return setStatusMessage;
}

describe('useExport KML', () => {
  it('saves the zones as KML, with the export border color, without fetching map data', async () => {
    const status = await exportAs('kml');
    expect(saved.kml).toHaveBeenCalledTimes(1);
    const [kml, filename] = saved.kml.mock.calls[0];
    expect(filename).toBe('zones.kml');
    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">');
    expect(kml).toContain(`${WEST},${NORTH}`);
    expect(kml).toContain('<color>fff6823b</color>');
    expect(fetchOSMData).not.toHaveBeenCalled();
    expect(status).toHaveBeenLastCalledWith('KML exporté: /tmp/zones.kml');
  });

  it('is not written twice when the KML format itself is exported with the KML option on', async () => {
    await exportAs('kml', { ...options, kmlAlongside: true });
    expect(saved.kml).toHaveBeenCalledTimes(1);
    expect(saved.kmlBeside).not.toHaveBeenCalled();
  });
});

describe('useExport KML alongside the map', () => {
  it('writes the zones as KML beside the exported PDF, without a second dialog', async () => {
    const status = await exportAs('pdf', { ...options, kmlAlongside: true });
    expect(saved.pdf).toHaveBeenCalledTimes(1);
    expect(saved.kmlBeside).toHaveBeenCalledTimes(1);
    const [kml, mapPath] = saved.kmlBeside.mock.calls[0];
    expect(mapPath).toBe('/tmp/carte.pdf');
    expect(kml).toContain('<kml xmlns="http://www.opengis.net/kml/2.2">');
    expect(kml).toContain('<color>fff6823b</color>');
    expect(status).toHaveBeenLastCalledWith(expect.stringMatching(/^PDF exporté: \/tmp\/carte\.pdf \(\d+ Ko\), KML: \/tmp\/carte\.kml$/));
  });

  it('does the same for the other map formats', async () => {
    const status = await exportAs('svg', { ...options, kmlAlongside: true });
    expect(saved.kmlBeside).toHaveBeenCalledWith(expect.stringContaining('<kml'), '/tmp/carte.svg');
    expect(status).toHaveBeenLastCalledWith('SVG exporté: /tmp/carte.svg, KML: /tmp/carte.kml');
  });

  it('writes nothing beside the map when the option is off', async () => {
    await exportAs('pdf');
    expect(saved.kmlBeside).not.toHaveBeenCalled();
  });

  it('writes nothing when the map export is cancelled', async () => {
    saved.pdf.mockResolvedValue({ success: false });
    const status = await exportAs('pdf', { ...options, kmlAlongside: true });
    expect(saved.kmlBeside).not.toHaveBeenCalled();
    expect(status).toHaveBeenLastCalledWith('Export annulé.');
  });

  it('tells when an existing KML was kept', async () => {
    saved.kmlBeside.mockResolvedValue({ success: false, cancelled: true, path: '/tmp/carte.kml' });
    const status = await exportAs('svg', { ...options, kmlAlongside: true });
    expect(status).toHaveBeenLastCalledWith('SVG exporté: /tmp/carte.svg, KML existant conservé: /tmp/carte.kml');
  });

  it('tells when the KML could not be written, the map export being done', async () => {
    saved.kmlBeside.mockResolvedValue({ success: false, error: 'Espace disque insuffisant.' });
    const status = await exportAs('svg', { ...options, kmlAlongside: true });
    expect(status).toHaveBeenLastCalledWith('SVG exporté: /tmp/carte.svg. Erreur KML: Espace disque insuffisant.');
  });
});

describe('useExport PDF', () => {
  it('georeferences the page over the selected bounds', async () => {
    await exportAs('pdf');
    expect(saved.pdf).toHaveBeenCalledTimes(1);
    const pdf = new TextDecoder('latin1').decode(saved.pdf.mock.calls[0][0] as ArrayBuffer);
    expect(pdf).toContain('/VP [<</Type /Viewport');
    expect(pdf).toContain(`/GPTS [${SOUTH} ${WEST} ${NORTH} ${WEST} ${NORTH} ${EAST} ${SOUTH} ${EAST}]`);
    expect(pdf).toContain('/EPSG 4326');
  });
});

describe('useExport PNG', () => {
  it('saves the encoded image', async () => {
    const status = await exportAs('png');
    expect(saved.png).toHaveBeenCalledTimes(1);
    expect(saved.png.mock.calls[0][0]).toBe(PNG);
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining('PNG exporté: /tmp/carte.png'));
  });

  it('refuses an image the canvas could not encode instead of saving an empty file', async () => {
    (HTMLCanvasElement.prototype as any).toDataURL = () => 'data:,';
    const status = await exportAs('png');
    expect(saved.png).not.toHaveBeenCalled();
    expect(status).toHaveBeenLastCalledWith(expect.stringMatching(/^Erreur: .*trop grande/));
  });

  it('keeps the canvas inside the sizes a browser can encode', async () => {
    const sizes: [number, number][] = [];
    (HTMLCanvasElement.prototype as any).toDataURL = function (this: HTMLCanvasElement) {
      sizes.push([this.width, this.height]);
      return PNG;
    };
    // A map zoomed in so far that the selection spans 60 000 preview pixels
    const hugeMap = {
      latLngToContainerPoint: (latLng: L.LatLng) => L.point((latLng.lng - WEST) * 1e7, (NORTH - latLng.lat) * 1e7),
    } as unknown as L.Map;
    await exportAs('png', options, hugeMap);
    expect(saved.png).toHaveBeenCalledTimes(1);
    expect(sizes.length).toBeGreaterThan(0);
    for (const [width, height] of sizes) {
      expect(width).toBeLessThanOrEqual(16384);
      expect(height).toBeLessThanOrEqual(16384);
      expect(width * height).toBeLessThanOrEqual(268435456);
    }
  });
});

describe('useExport to a given path (AI clients)', () => {
  const saveOutput = vi.fn();

  beforeEach(() => {
    saveOutput.mockReset().mockImplementation(async (requested: string, format: string) =>
      ({ success: true, path: `/out/${requested}.${format === 'jpeg' ? 'jpg' : format}` }));
    (window as any).electronAPI.mcp = { saveOutput };
  });

  async function exportTo(format: 'kml' | 'pdf' | 'svg' | 'png', target: { path: string; overwrite: boolean; kmlAlongside?: boolean }, exportOptions = options) {
    const setStatusMessage = vi.fn();
    const { result } = renderHook(() => useExport(map, multiZoneState, MAPS_STYLE, exportOptions, undefined, false, setStatusMessage));
    let outcome: unknown;
    await act(async () => { outcome = await result.current.handleExport(format, target); });
    return { outcome, setStatusMessage };
  }

  it('writes into the MCP folder without a dialog, and gives the path and size', async () => {
    const { outcome } = await exportTo('svg', { path: 'lyon/centre', overwrite: false });
    expect(saved.svg).not.toHaveBeenCalled();
    expect(saveOutput).toHaveBeenCalledWith('lyon/centre', 'svg', { text: expect.stringContaining('<svg') }, false);
    expect(outcome).toMatchObject({ success: true, path: '/out/lyon/centre.svg' });
  });

  it('sends the PDF as bytes and the PNG as a data URL, with their size', async () => {
    const pdf = await exportTo('pdf', { path: 'carte', overwrite: true });
    expect(saveOutput.mock.calls[0][2].bytes).toBeInstanceOf(ArrayBuffer);
    expect(saveOutput.mock.calls[0][3]).toBe(true);
    expect((pdf.outcome as { sizeKB: number }).sizeKB).toBeGreaterThan(0);
    await exportTo('png', { path: 'carte', overwrite: false });
    expect(saveOutput.mock.calls[1][2]).toEqual({ dataUrl: PNG });
  });

  it('writes the zones KML beside the map when the target asks, whatever the option', async () => {
    const { outcome } = await exportTo('svg', { path: 'carte', overwrite: false, kmlAlongside: true });
    expect(saved.kmlBeside).not.toHaveBeenCalled();
    expect(saveOutput).toHaveBeenLastCalledWith('carte', 'kml', { text: expect.stringContaining('<kml') }, false);
    expect(outcome).toMatchObject({ success: true, kmlPath: '/out/carte.kml' });
  });

  it('exports the KML format itself to the path', async () => {
    const { outcome } = await exportTo('kml', { path: 'zones', overwrite: false });
    expect(saved.kml).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ success: true, path: '/out/zones.kml' });
  });

  it('gives the error of the write', async () => {
    saveOutput.mockResolvedValue({ success: false, error: '/out/carte.svg existe déjà.' });
    const { outcome, setStatusMessage } = await exportTo('svg', { path: 'carte', overwrite: false });
    expect(outcome).toEqual({ success: false, error: '/out/carte.svg existe déjà.' });
    expect(setStatusMessage).toHaveBeenLastCalledWith('Erreur: /out/carte.svg existe déjà.');
  });
});

describe('useExport data', () => {
  it('leaves out of the SVG what a wider view loaded around the zone', async () => {
    const node = (id: number, lat: number, lon: number) => ({ type: 'node', id, lat, lon });
    const road = (id: number, highway: string, nodes: number[]) => ({ type: 'way', id, nodes, tags: { highway } });
    vi.mocked(fetchOSMData).mockResolvedValueOnce({ elements: [
      node(1, 48.856, 2.351), node(2, 48.856, 2.355), road(10, 'residential', [1, 2]),
      node(3, 48.9, 2.45), node(4, 48.9, 2.46), road(11, 'motorway', [3, 4]),
    ] });
    await exportAs('svg');
    const svg = String(saved.svg.mock.calls[0][0]);
    expect(svg).toMatch(/<path class="[^"]*residential/);
    expect(svg).not.toMatch(/<path class="[^"]*motorway/);
  });
});
