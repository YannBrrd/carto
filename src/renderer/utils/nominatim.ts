/**
 * Place search with Nominatim (OpenStreetMap): the address search field and the AI clients.
 * The main process adds the User-Agent Nominatim requires; its usage policy asks for one
 * request per second at most
 */

export interface PlaceResult {
  id: number;
  displayName: string;
  lat: number;
  lon: number;
  bbox?: { south: number; west: number; north: number; east: number };
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  boundingbox?: string[];
}

export function parseNominatimResults(data: unknown): PlaceResult[] {
  if (!Array.isArray(data)) return [];
  return (data as NominatimResult[]).flatMap(result => {
    const lat = parseFloat(result.lat);
    const lon = parseFloat(result.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    // Nominatim gives [south, north, west, east]
    const box = result.boundingbox?.map(parseFloat);
    const place: PlaceResult = { id: result.place_id, displayName: result.display_name, lat, lon };
    if (box && box.length === 4 && box.every(Number.isFinite)) {
      place.bbox = { south: box[0], north: box[1], west: box[2], east: box[3] };
    }
    return [place];
  });
}

const MIN_INTERVAL_MS = 1000;
let lastRequest = 0;

export async function searchPlaces(query: string, limit = 5, fetchFn: typeof fetch = fetch): Promise<PlaceResult[]> {
  const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  lastRequest = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=${limit}&addressdetails=1`;
  const response = await fetchFn(url);
  if (!response.ok) throw new Error(`Recherche d'adresse impossible (HTTP ${response.status}).`);
  return parseNominatimResults(await response.json());
}
