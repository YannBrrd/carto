/**
 * Zones given by an AI client (carto_set_zones): polygons, a KML text or a bounding box,
 * checked as a territory KML is (readTerritoryKml): a wrong input is refused as a whole
 */

import L from 'leaflet';
import { Zone } from '../types';
import { MAX_ZONES } from '../utils/zoneUtils';
import { hasNoArea, readTerritoryKml } from '../utils/kmlReader';

export interface Bbox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface ZoneInput {
  /** Rings of [lat, lon] points */
  polygons?: number[][][];
  kml?: string;
  bbox?: Bbox;
}

export type ZoneInputResult = { ok: true; zones: Zone[] } | { ok: false; message: string };

const validPoint = (point: unknown): point is [number, number] =>
  Array.isArray(point) && point.length === 2
  && point.every(value => typeof value === 'number' && Number.isFinite(value))
  && Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180;

export const bboxRing = ({ south, west, north, east }: Bbox): number[][] =>
  [[south, west], [north, west], [north, east], [south, east]];

function zoneOfRing(ring: unknown, number: number): Zone {
  if (!Array.isArray(ring) || !ring.every(validPoint)) {
    throw new Error(`Zone ${number} : coordonnées invalides ([latitude, longitude] attendus).`);
  }
  const points = ring.map(([lat, lon]) => [lat, lon]);
  const [first, last] = [points[0], points[points.length - 1]];
  if (points.length > 1 && first[0] === last[0] && first[1] === last[1]) points.pop();
  if (new Set(points.map(point => point.join())).size < 3 || hasNoArea(points)) {
    throw new Error(`Zone ${number} : moins de trois points distincts ou surface nulle.`);
  }
  return {
    id: `mcp-zone-${number}`,
    type: 'Polygon',
    coordinates: points,
    bounds: L.latLngBounds(points.map(([lat, lon]) => L.latLng(lat, lon))),
  };
}

export function zonesFromInput(input: ZoneInput): ZoneInputResult {
  if (input.kml !== undefined) {
    const read = readTerritoryKml(input.kml);
    return read.ok ? read : { ok: false, message: `KML refusé : ${read.message}` };
  }
  let rings: unknown[];
  if (input.bbox) {
    const { south, west, north, east } = input.bbox;
    if (!(south < north) || !(west < east)) {
      return { ok: false, message: 'Emprise invalide : south < north et west < east attendus.' };
    }
    rings = [bboxRing(input.bbox)];
  } else if (Array.isArray(input.polygons) && input.polygons.length > 0) {
    rings = input.polygons;
  } else {
    return { ok: false, message: 'Aucune zone : indiquez polygons, kml ou bbox.' };
  }
  if (rings.length > MAX_ZONES) return { ok: false, message: `${rings.length} zones : ${MAX_ZONES} au maximum.` };
  try {
    return { ok: true, zones: rings.map((ring, index) => zoneOfRing(ring, index + 1)) };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}

/** Zones as an AI client reads them */
export function describeZones(zones: Zone[]) {
  return zones.map((zone, index) => {
    const lats = zone.coordinates.map(([lat]) => lat);
    const lons = zone.coordinates.map(([, lon]) => lon);
    return {
      id: zone.id,
      name: `Zone ${index + 1}`,
      points: zone.coordinates.length,
      polygon: zone.coordinates,
      bbox: { south: Math.min(...lats), west: Math.min(...lons), north: Math.max(...lats), east: Math.max(...lons) },
    };
  });
}
