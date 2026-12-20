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
  // OSM object of the place (r75022: relation 75022), when Nominatim names one
  osmRef?: string;
  // Commune of the place (city, town or village of its address)
  commune?: string;
}

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  boundingbox?: string[];
  osm_type?: string;
  osm_id?: number;
  address?: Record<string, string>;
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
    if (/^(node|way|relation)$/.test(result.osm_type ?? '') && Number.isInteger(result.osm_id)) {
      place.osmRef = `${result.osm_type![0]}${result.osm_id}`;
    }
    const commune = result.address?.city ?? result.address?.town ?? result.address?.village;
    if (typeof commune === 'string') place.commune = commune;
    return [place];
  });
}

const MIN_INTERVAL_MS = 1000;
let lastRequest = 0;

async function request(params: string, fetchFn: typeof fetch): Promise<PlaceResult[]> {
  const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  lastRequest = Date.now();
  const response = await fetchFn(`https://nominatim.openstreetmap.org/search?format=json&${params}&addressdetails=1`);
  if (!response.ok) throw new Error(`Recherche d'adresse impossible (HTTP ${response.status}).`);
  return parseNominatimResults(await response.json());
}

export const searchPlaces = (query: string, limit = 5, fetchFn: typeof fetch = fetch): Promise<PlaceResult[]> =>
  request(`q=${encodeURIComponent(query)}&limit=${limit}`, fetchFn);

/**
 * Communes for a name or a French postal code (five digits). A name is asked for settlements
 * only: a free search also gives the town hall and the streets named after the commune
 */
export const searchCommunes = (text: string, fetchFn: typeof fetch = fetch): Promise<PlaceResult[]> =>
  /^\d{5}$/.test(text.trim())
    ? searchPostalCode(text.trim(), fetchFn)
    : request(`q=${encodeURIComponent(text.trim())}&featureType=settlement&limit=5`, fetchFn);

/** The area of a French postal code: asked as a free text, five digits match postal codes of the whole world */
export const searchPostalCode = (code: string, fetchFn: typeof fetch = fetch): Promise<PlaceResult[]> =>
  request(`postalcode=${encodeURIComponent(code)}&countrycodes=fr&limit=5`, fetchFn);
