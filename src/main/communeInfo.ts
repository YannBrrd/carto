/**
 * Communes whose map data is kept on disk: what the list shows of each, and the check of
 * what the window sends to be saved. Shared by both processes (no Node or Electron import)
 */

export interface CommuneBox { south: number; west: number; north: number; east: number }

/** What the window knows of a commune when it saves its data */
export interface CommuneInfo {
  // OSM object of the commune (r75022: relation 75022), also the name of its file
  id: string;
  name: string;
  // Bounds the data was downloaded for, margin included
  bbox: CommuneBox;
  // Date of the OSM data (timestamp_osm_base of Overpass), when the answer gave it
  dataDate: string | null;
  elements: number;
}

export interface CommuneEntry extends CommuneInfo {
  savedAt: string;
  // Size of the file on disk
  bytes: number;
}

// An OSM object (r75022) or a French commune by its INSEE code (c78586, c2A004)
const ID = /^([nwr]\d{1,18}|c\d[\dAB]\d{3})$/;

/** The commune information of a save request; throws when a field is missing or wrong (the id names a file) */
export function parseCommuneInfo(value: unknown): CommuneInfo {
  const fail = (field: string): never => { throw new Error(`Commune invalide : ${field}`); };
  if (typeof value !== 'object' || value === null) return fail('format');
  const { id, name, bbox, dataDate, elements } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !ID.test(id)) return fail('id');
  if (typeof name !== 'string' || name.length === 0 || name.length > 200) return fail('name');
  if (typeof bbox !== 'object' || bbox === null) return fail('bbox');
  const { south, west, north, east } = bbox as Record<string, unknown>;
  const numbers = [south, west, north, east];
  if (!numbers.every(n => typeof n === 'number' && Number.isFinite(n)) || (south as number) >= (north as number) || (west as number) >= (east as number)) return fail('bbox');
  if (dataDate !== null && (typeof dataDate !== 'string' || Number.isNaN(Date.parse(dataDate)))) return fail('dataDate');
  if (typeof elements !== 'number' || !Number.isInteger(elements) || elements < 0) return fail('elements');
  return { id, name, bbox: { south, west, north, east } as CommuneBox, dataDate: dataDate as string | null, elements };
}

export const isCommuneId = (id: unknown): id is string => typeof id === 'string' && ID.test(id);
