/**
 * Communes whose map data is kept on disk (`communeStore.ts` in the main process): the editor
 * and the export get the data of a view they cover from there, without Overpass
 */

import L from 'leaflet';
import type { CommuneBox, CommuneEntry } from '../../main/communeInfo';
import {
  buildOfflineIndex, offlineDataInBounds, expandBounds, buildOverpassQuery, fetchFromOverpass, setLocalSource, OfflineIndex,
} from './osmData';
import type { PlaceResult } from './nominatim';

// Around the commune (about 300 m), so the surroundings of a territory at its edge are drawn
const MARGIN_LAT = 0.003;
const MARGIN_LON = 0.004;
// shortcut: one Overpass query per commune, refused above this area (about 80 km² in France, four times Sartrouville); download large cities in tiles to lift it
export const MAX_AREA_DEG2 = 0.01;
// A commune is a heavier query than a view: 90 s for the server, and time for 40 MB to arrive
const QUERY_TIMEOUT_S = 90;
const DOWNLOAD_TIMEOUT_MS = 150_000;
// A download waits its turn in the background, so it can insist: the servers that refuse ask to
// try again later. Waits before the second and third rounds (emptied by the tests)
export const downloadRetry = { waitsMs: [10_000, 30_000] };
// Data older than this is taken from a server only when no other one answers
const FRESH_MS = 7 * 24 * 3600 * 1000;

// Age of the data, in days, above which the application warns at startup (preference, 0: never)
const MAX_AGE_PREFERENCE = 'communeMaxAgeDays';
export const DEFAULT_MAX_AGE_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;

export async function maxAgeDays(): Promise<number> {
  const saved = await (window.electronAPI as Window['electronAPI'] | undefined)?.getPreference?.<number>(MAX_AGE_PREFERENCE);
  return typeof saved === 'number' && Number.isInteger(saved) && saved >= 0 ? saved : DEFAULT_MAX_AGE_DAYS;
}

export async function setMaxAgeDays(days: number): Promise<void> {
  await window.electronAPI.setPreference(MAX_AGE_PREFERENCE, days);
}

/** The communes whose data (its OSM date, else its download) is older than the limit; none when the limit is 0 */
export function outdatedCommunes(list: CommuneEntry[], days: number, now: number = Date.now()): CommuneEntry[] {
  return days > 0 ? list.filter(entry => now - Date.parse(entry.dataDate ?? entry.savedAt) > days * DAY_MS) : [];
}

export type CommuneTarget = Pick<CommuneEntry, 'id' | 'name' | 'bbox'>;

const overlaps = (a: CommuneBox, b: CommuneBox): boolean =>
  a.south < b.north && a.north > b.south && a.west < b.east && a.east > b.west;

/** True when the boxes together cover the whole view */
export function covers(view: CommuneBox, boxes: CommuneBox[]): boolean {
  if (view.south >= view.north || view.west >= view.east) return true;  // Nothing left to cover
  const box = boxes.find(candidate => overlaps(candidate, view));
  if (!box) return false;
  // What the box leaves of the view, at most four strips, is for the other boxes
  const others = boxes.filter(candidate => candidate !== box);
  const south = Math.max(view.south, box.south);
  const north = Math.min(view.north, box.north);
  return [
    { ...view, north: box.south },
    { ...view, south: box.north },
    { south, north, west: view.west, east: box.west },
    { south, north, west: box.east, east: view.east },
  ].every(strip => covers({
    south: Math.max(strip.south, view.south), north: Math.min(strip.north, view.north),
    west: Math.max(strip.west, view.west), east: Math.min(strip.east, view.east),
  }, others));
}

const api = () => (window.electronAPI as Window['electronAPI'] | undefined)?.communes;

let entries: CommuneEntry[] = [];
// Data of the communes a view needed, read from disk once per session
const indexes = new Map<string, Promise<OfflineIndex | null>>();

// Last view answered: a view inside it gets the same data set, so nothing is rebuilt.
// Not a much smaller view: with its margin a view covers about twice its area, 8 times one zoom level closer
const MAX_REUSED_AREA = 4;
const areaOf = (bounds: L.LatLngBounds) => (bounds.getNorth() - bounds.getSouth()) * (bounds.getEast() - bounds.getWest());
let lastView: { bounds: L.LatLngBounds; communes: CommuneEntry[]; data: { elements: any[] } } | null = null;

export const localCommunes = (): CommuneEntry[] => entries;

function indexOf(id: string): Promise<OfflineIndex | null> {
  let index = indexes.get(id);
  if (!index) {
    // shortcut: a commune is parsed on the main thread (1 to 2 s for 40 MB), move to a worker if it shows
    index = (async () => {
      const text = await api()?.read(id);
      return text ? buildOfflineIndex(JSON.parse(text)) : null;
    })().catch(() => null);
    indexes.set(id, index);
  }
  return index;
}

/** The data of a view from the communes on disk, null when they do not cover it or cannot be read */
async function localData(bounds: L.LatLngBounds): Promise<{ elements: any[] } | null> {
  const view = { south: bounds.getSouth(), west: bounds.getWest(), north: bounds.getNorth(), east: bounds.getEast() };
  const touched = entries.filter(entry => overlaps(entry.bbox, view));
  if (touched.length === 0 || !covers(view, touched.map(entry => entry.bbox))) return null;
  // The margin of the last view may enter a commune that was not read for it
  if (lastView?.bounds.contains(bounds) && areaOf(lastView.bounds) <= MAX_REUSED_AREA * areaOf(bounds)
    && touched.every(entry => lastView!.communes.includes(entry))) return lastView.data;
  const listAsked = entries;
  const wider = expandBounds(bounds);
  const parts: { elements: any[] }[] = [];
  for (const entry of touched) {
    const index = await indexOf(entry.id);
    if (!index) return null;
    parts.push(offlineDataInBounds(index, wider));
  }
  // Neighbouring communes share the elements of their common margin
  const seen = new Set<string>();
  const data = parts.length === 1 ? parts[0] : { elements: parts.flatMap(part => part.elements).filter(element => {
    const key = element.type[0] + element.id;
    return seen.has(key) ? false : (seen.add(key), true);
  }) };
  // A commune refreshed or removed meanwhile makes this data out of date
  if (entries === listAsked) lastView = { bounds: wider, communes: touched, data };
  return data;
}

async function refreshList(): Promise<CommuneEntry[]> {
  entries = await api()?.list() ?? [];
  lastView = null;
  for (const id of [...indexes.keys()]) {
    if (!entries.some(entry => entry.id === id)) indexes.delete(id);
  }
  return entries;
}

let listed: Promise<unknown> | null = null;

/**
 * The data of the bounds from the communes on disk, for the batch export: null when they do not
 * cover them. Reads the list by itself, the hidden windows of the batch having no editor
 */
export async function localCommuneData(bounds: L.LatLngBounds): Promise<{ elements: any[] } | null> {
  if (!api()) return null;
  listed ??= refreshList().catch(() => {});
  await listed;
  return localData(bounds).catch(() => null);
}

/** Reads the list of the communes on disk and answers the views they cover from now on */
export async function initLocalCommunes(): Promise<CommuneEntry[]> {
  if (!api()) return [];
  setLocalSource(localData);
  return refreshList();
}

/** The commune to download for a place found by the search; throws with a French message when it cannot be */
export function communeOf(place: PlaceResult): CommuneTarget {
  if (!place.bbox || !place.osmRef) throw new Error('Ce lieu n\'a pas d\'emprise : choisissez une commune ou un code postal.');
  const bbox = {
    south: place.bbox.south - MARGIN_LAT, north: place.bbox.north + MARGIN_LAT,
    west: place.bbox.west - MARGIN_LON, east: place.bbox.east + MARGIN_LON,
  };
  if ((bbox.north - bbox.south) * (bbox.east - bbox.west) > MAX_AREA_DEG2) {
    throw new Error('Emprise trop grande pour un seul téléchargement : choisissez une commune plus petite ou un code postal.');
  }
  // "78500, L'Union, Sartrouville, …" for a postal code (named after its commune, not the suburb
  // Nominatim puts first), "Sartrouville, …" for a commune
  const [first, second] = place.displayName.split(',').map(part => part.trim());
  const town = place.commune ?? second;
  return { id: place.osmRef, name: /^\d+$/.test(first) && town ? `${first} ${town}` : first, bbox };
}

async function download(target: CommuneTarget): Promise<CommuneEntry[]> {
  const store = api();
  if (!store) throw new Error('Enregistrement impossible dans cette fenêtre.');
  const dateOf = (answer: any): string | null => typeof answer?.osm3s?.timestamp_osm_base === 'string' ? answer.osm3s.timestamp_osm_base : null;
  const isFresh = (answer: any) => { const date = dateOf(answer); return date === null || Date.now() - Date.parse(date) < FRESH_MS; };
  const query = buildOverpassQuery(target.bbox, QUERY_TIMEOUT_S);
  let data: any;
  for (let round = 0; ; round++) {
    try {
      data = await fetchFromOverpass(query, { timeoutMs: DOWNLOAD_TIMEOUT_MS, isFresh });
      break;
    } catch (error) {
      const wait = downloadRetry.waitsMs[round];
      if (wait === undefined) throw error;
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
  const dataDate = dateOf(data);
  await store.save({ id: target.id, name: target.name, bbox: target.bbox, dataDate, elements: data.elements?.length ?? 0 }, JSON.stringify(data));
  indexes.delete(target.id);
  return refreshList();
}

// Downloads asked together run one after the other: the public Overpass servers refuse
// several heavy queries at once from one address
let downloads: Promise<unknown> = Promise.resolve();

/** Downloads the data of a commune (again, to refresh it) and keeps it on disk, after the downloads already asked; gives the new list */
export function downloadCommune(target: CommuneTarget): Promise<CommuneEntry[]> {
  const result = downloads.then(() => download(target));
  downloads = result.catch(() => {});
  return result;
}

export async function removeCommune(id: string): Promise<CommuneEntry[]> {
  await api()?.remove(id);
  return refreshList();
}
