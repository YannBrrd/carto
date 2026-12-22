import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import L from 'leaflet';
import type { CommuneEntry } from '../../main/communeInfo';
import {
  covers, communeOf, downloadCommune, removeCommune, initLocalCommunes, localCommunes, MAX_AREA_DEG2, outdatedCommunes, maxAgeDays, downloadRetry, localCommuneData,
} from './localCommunes';
import { fetchOSMData, clearAllCaches, setLocalSource } from './osmData';

const box = (south: number, west: number, north: number, east: number) => ({ south, west, north, east });

describe('covers', () => {
  const west = box(0, 0, 10, 10);
  const east = box(0, 10, 10, 20);

  it('is true for a view inside one box, false when it leaves it', () => {
    expect(covers(box(2, 2, 8, 8), [west])).toBe(true);
    expect(covers(box(2, 2, 8, 12), [west])).toBe(false);
    expect(covers(box(20, 20, 30, 30), [west])).toBe(false);
  });

  it('is true for a view across neighbouring boxes, false across a gap', () => {
    expect(covers(box(2, 5, 8, 15), [west, east])).toBe(true);
    expect(covers(box(2, 5, 8, 15), [west, box(0, 11, 10, 20)])).toBe(false);
    expect(covers(box(2, 5, 12, 15), [west, east])).toBe(false);
  });

  it('needs every corner of an L-shaped cover', () => {
    const north = box(10, 0, 20, 10);
    expect(covers(box(5, 5, 15, 15), [west, east, north])).toBe(false);
    expect(covers(box(5, 5, 15, 15), [west, east, north, box(10, 10, 20, 20)])).toBe(true);
  });
});

describe('communeOf', () => {
  const place = { id: 1, displayName: 'Sartrouville, Saint-Germain-en-Laye, Yvelines, France', lat: 48.94, lon: 2.17, osmRef: 'r75022', bbox: box(48.92, 2.14, 48.95, 2.21) };

  it('names the commune and adds a margin around its bounds', () => {
    const target = communeOf(place);
    expect(target).toMatchObject({ id: 'r75022', name: 'Sartrouville' });
    expect(target.bbox.south).toBeCloseTo(48.917);
    expect(target.bbox.east).toBeCloseTo(2.214);
  });

  it('names a postal code with its first commune', () => {
    expect(communeOf({ ...place, displayName: '78600, Maisons-Laffitte, Yvelines, France' }).name).toBe('78600 Maisons-Laffitte');
    expect(communeOf({ ...place, displayName: '78500, L\'Union, Sartrouville, France', commune: 'Sartrouville' }).name).toBe('78500 Sartrouville');
  });

  it('refuses a place without bounds or OSM object, and bounds too large for one download', () => {
    expect(() => communeOf({ ...place, bbox: undefined })).toThrow('emprise');
    expect(() => communeOf({ ...place, osmRef: undefined })).toThrow('emprise');
    const side = Math.sqrt(MAX_AREA_DEG2);
    expect(() => communeOf({ ...place, bbox: box(48, 2, 48 + side, 2 + side) })).toThrow('trop grande');
  });
});

describe('age of the data', () => {
  const entry = (id: string, dataDate: string | null, savedAt: string) =>
    ({ id, name: id, bbox: box(0, 0, 1, 1), dataDate, savedAt, bytes: 1, elements: 1 });
  const now = Date.parse('2026-12-20T12:00:00Z');
  const list = [
    entry('recent', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'),
    entry('old', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z'),
    entry('late-server', '2026-07-24T00:00:00Z', '2026-12-19T00:00:00Z'),
    entry('undated', null, '2026-10-01T00:00:00Z'),
  ];

  it('lists the communes whose data is older than the limit, by the date of the data', () => {
    expect(outdatedCommunes(list, 30, now).map(commune => commune.id)).toEqual(['old', 'late-server', 'undated']);
    expect(outdatedCommunes(list, 90, now).map(commune => commune.id)).toEqual(['late-server']);
  });

  it('never warns with a limit of 0', () => {
    expect(outdatedCommunes(list, 0, now)).toEqual([]);
  });

  it('reads the limit from the preferences, 30 days when unset or wrong', async () => {
    const preference = (value: unknown) => { (window as any).electronAPI = { getPreference: async () => value }; };
    preference(7);
    expect(await maxAgeDays()).toBe(7);
    preference(0);
    expect(await maxAgeDays()).toBe(0);
    for (const wrong of [null, -3, 1.5, '12']) {
      preference(wrong);
      expect(await maxAgeDays()).toBe(30);
    }
    delete (window as any).electronAPI;
    expect(await maxAgeDays()).toBe(30);
  });
});

describe('communes on disk', () => {
  const bbox = box(48.90, 2.10, 48.96, 2.22);
  const inside = { type: 'way', id: 10, nodes: [1, 2], tags: { highway: 'residential' } };
  const stored = { elements: [{ type: 'node', id: 1, lat: 48.93, lon: 2.16 }, { type: 'node', id: 2, lat: 48.931, lon: 2.161 }, inside] };
  let files: Map<string, string>;
  let list: CommuneEntry[];
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    files = new Map();
    list = [];
    (window as any).electronAPI = { communes: {
      list: async () => list,
      save: vi.fn(async (info: any, json: string) => {
        files.set(info.id, json);
        const entry = { ...info, savedAt: '2026-12-20T17:00:00.000Z', bytes: json.length };
        list = [...list.filter(other => other.id !== info.id), entry];
        return entry;
      }),
      read: vi.fn(async (id: string) => files.get(id) ?? null),
      remove: async (id: string) => { files.delete(id); list = list.filter(entry => entry.id !== id); },
    } };
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ osm3s: { timestamp_osm_base: '2026-12-20T16:20:12Z' }, ...stored })));
    vi.stubGlobal('fetch', fetchMock);
    clearAllCaches();
    downloadRetry.waitsMs = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setLocalSource(null);
    delete (window as any).electronAPI;
  });

  const view = (south: number, west: number, north: number, east: number) => L.latLngBounds([south, west], [north, east]);

  it('downloads a commune with the map query of its bounds and keeps it with the date of its data', async () => {
    await initLocalCommunes();
    const entries = await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    expect(decodeURIComponent(fetchMock.mock.calls[0][0] as string)).toContain('[timeout:90]');
    expect(decodeURIComponent(fetchMock.mock.calls[0][0] as string)).toContain('way["highway"](48.9,2.1,48.96,2.22)');
    expect(entries).toEqual(localCommunes());
    expect(entries[0]).toMatchObject({ id: 'r75022', name: 'Sartrouville', bbox, dataDate: '2026-12-20T16:20:12Z', elements: 3 });
  });

  it('runs the downloads asked together one after the other, a failed one not stopping the next', async () => {
    await initLocalCommunes();
    let running = 0;
    let most = 0;
    let calls = 0;
    fetchMock.mockImplementation(async () => {
      most = Math.max(most, ++running);
      const failing = ++calls <= 3;  // The three servers refuse the first commune
      await new Promise(resolve => setTimeout(resolve, 20));
      running--;
      return failing ? new Response('busy', { status: 504 }) : new Response(JSON.stringify(stored));
    });
    const first = downloadCommune({ id: 'r1', name: 'Ouest', bbox });
    const second = downloadCommune({ id: 'r2', name: 'Est', bbox });
    await expect(first).rejects.toThrow('surchargés');
    expect((await second).map(entry => entry.id)).toEqual(['r2']);
    expect(most).toBe(1);
    expect(calls).toBe(4);
  }, 15000);

  it('tries the servers again after a wait when all of them refused', async () => {
    await initLocalCommunes();
    downloadRetry.waitsMs = [1, 1];
    let calls = 0;
    fetchMock.mockImplementation(async () => ++calls <= 3 ? new Response('busy', { status: 502 }) : new Response(JSON.stringify(stored)));
    expect((await downloadCommune({ id: 'r1', name: 'Ouest', bbox })).map(entry => entry.id)).toEqual(['r1']);
    expect(calls).toBe(4);
  });

  it('gives up after the last wait, with the reason', async () => {
    await initLocalCommunes();
    downloadRetry.waitsMs = [1];
    fetchMock.mockImplementation(async () => new Response('busy', { status: 502 }));
    await expect(downloadCommune({ id: 'r1', name: 'Ouest', bbox })).rejects.toThrow('surchargés');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('prefers a server with recent data to one months behind, and takes the latest when all are behind', async () => {
    await initLocalCommunes();
    const answer = (date: string) => new Response(JSON.stringify({ osm3s: { timestamp_osm_base: date }, ...stored }));
    const recent = new Date(Date.now() - 3600_000).toISOString();
    fetchMock.mockImplementationOnce(async () => answer('2026-07-24T10:00:00Z')).mockImplementationOnce(async () => answer(recent));
    expect((await downloadCommune({ id: 'r1', name: 'Ouest', bbox }))[0].dataDate).toBe(recent);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockReset();
    fetchMock.mockImplementationOnce(async () => answer('2026-07-24T10:00:00Z'))
      .mockImplementationOnce(async () => answer('2026-09-01T10:00:00Z'))
      .mockImplementation(async () => new Response('busy', { status: 502 }));
    expect((await downloadCommune({ id: 'r1', name: 'Ouest', bbox }))[0].dataDate).toBe('2026-09-01T10:00:00Z');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('answers a view inside a commune from the disk, without Overpass', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    fetchMock.mockClear();
    const data = await fetchOSMData(view(48.925, 2.155, 48.935, 2.165));
    expect(data.elements.map((element: any) => element.id).sort()).toEqual([1, 10, 2]);
    await fetchOSMData(view(48.92, 2.15, 48.94, 2.17));
    expect(fetchMock).not.toHaveBeenCalled();
    expect((window as any).electronAPI.communes.read).toHaveBeenCalledTimes(1);
  });

  it('gives the batch export the data of the bounds a commune covers, nothing for the others or without the store', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    fetchMock.mockClear();
    const data = await localCommuneData(view(48.925, 2.155, 48.935, 2.165));
    expect(data!.elements.map((element: any) => element.id).sort()).toEqual([1, 10, 2]);
    expect(await localCommuneData(view(48.95, 2.20, 48.97, 2.24))).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    delete (window as any).electronAPI;
    expect(await localCommuneData(view(48.925, 2.155, 48.935, 2.165))).toBeNull();
  });

  it('asks Overpass for a view that leaves the communes, or once the commune is removed', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    fetchMock.mockClear();
    await fetchOSMData(view(48.95, 2.20, 48.97, 2.24));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clearAllCaches();
    expect(await removeCommune('r75022')).toEqual([]);
    await fetchOSMData(view(48.925, 2.155, 48.935, 2.165));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives the elements shared by two neighbouring communes once', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r1', name: 'Ouest', bbox: box(48.90, 2.10, 48.96, 2.16) });
    await downloadCommune({ id: 'r2', name: 'Est', bbox: box(48.90, 2.16, 48.96, 2.22) });
    fetchMock.mockClear();
    const data = await fetchOSMData(view(48.925, 2.155, 48.935, 2.165));
    expect(data.elements).toHaveLength(3);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers a small move with the same data set, until the commune is refreshed', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    const first = await fetchOSMData(view(48.925, 2.155, 48.935, 2.165));
    expect(await fetchOSMData(view(48.926, 2.156, 48.936, 2.166))).toBe(first);
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    expect(await fetchOSMData(view(48.925, 2.155, 48.935, 2.165))).not.toBe(first);
  });

  it('gives a much smaller view its own data, not all of the wide view before it', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    const wide = await fetchOSMData(view(48.92, 2.15, 48.94, 2.17));
    expect(wide.elements).toHaveLength(3);
    expect((await fetchOSMData(view(48.921, 2.151, 48.923, 2.153))).elements).toEqual([]);
  });

  it('reads the neighbouring commune a small move enters', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r1', name: 'Ouest', bbox: box(48.90, 2.10, 48.96, 2.16) });
    const cafe = { type: 'node', id: 3, lat: 48.93, lon: 2.1605, tags: { amenity: 'cafe' } };
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ elements: [cafe] })));
    await downloadCommune({ id: 'r2', name: 'Est', bbox: box(48.90, 2.16, 48.96, 2.22) });
    await fetchOSMData(view(48.925, 2.149, 48.935, 2.159));
    const data = await fetchOSMData(view(48.925, 2.151, 48.935, 2.161));
    expect(data.elements.map((element: any) => element.id)).toContain(3);
  });

  it('falls back on Overpass when the file of a commune cannot be read', async () => {
    await initLocalCommunes();
    await downloadCommune({ id: 'r75022', name: 'Sartrouville', bbox });
    files.clear();
    fetchMock.mockClear();
    await fetchOSMData(view(48.925, 2.155, 48.935, 2.165));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
