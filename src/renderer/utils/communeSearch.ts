/**
 * Suggestions of French communes while typing, from geo.api.gouv.fr (the State's communes API,
 * made for completion). Nominatim cannot serve here: its usage policy forbids autocomplete
 */
import type { PlaceResult } from './nominatim';

interface GeoCommune {
  nom?: unknown;
  code?: unknown;
  codesPostaux?: unknown;
  bbox?: { coordinates?: unknown };
}

// INSEE code of a commune: five characters, 2A and 2B for Corsica
const INSEE = /^\d[\dAB]\d{3}$/;

export function parseGeoCommunes(data: unknown): PlaceResult[] {
  if (!Array.isArray(data)) return [];
  return (data as GeoCommune[]).flatMap((commune, index) => {
    const ring = (commune.bbox?.coordinates as number[][][] | undefined)?.[0];
    if (typeof commune.nom !== 'string' || typeof commune.code !== 'string' || !INSEE.test(commune.code) || !Array.isArray(ring)) return [];
    const lons = ring.map(point => point?.[0]);
    const lats = ring.map(point => point?.[1]);
    if (ring.length < 4 || ![...lons, ...lats].every(Number.isFinite)) return [];
    const bbox = { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lons), east: Math.max(...lons) };
    const postal = Array.isArray(commune.codesPostaux) ? commune.codesPostaux.filter(code => typeof code === 'string').join(' ') : '';
    return [{
      id: index,
      // The part before the comma names the downloaded commune (communeOf)
      displayName: postal ? `${commune.nom}, ${postal}` : commune.nom,
      lat: (bbox.south + bbox.north) / 2, lon: (bbox.west + bbox.east) / 2,
      bbox, osmRef: `c${commune.code}`, commune: commune.nom,
    }];
  });
}

/** Communes whose name starts like the text, or of a postal code (five digits); nothing for a shorter text */
export async function suggestCommunes(text: string, fetchFn: typeof fetch = fetch): Promise<PlaceResult[]> {
  const typed = text.trim();
  const filter = /^\d{5}$/.test(typed) ? `codePostal=${typed}` : /^\d*$/.test(typed) || typed.length < 2 ? null : `nom=${encodeURIComponent(typed)}`;
  if (!filter) return [];
  const response = await fetchFn(`https://geo.api.gouv.fr/communes?${filter}&fields=nom,code,codesPostaux,bbox&boost=population&limit=6`);
  if (!response.ok) throw new Error(`Suggestions de communes impossibles (HTTP ${response.status}).`);
  return parseGeoCommunes(await response.json());
}
