import { describe, it, expect, vi } from 'vitest';
import { parseNominatimResults, searchPlaces, searchPostalCode, searchCommunes } from './nominatim';

const lyon = { place_id: 1, display_name: 'Lyon, France', lat: '45.76', lon: '4.83', boundingbox: ['45.70', '45.80', '4.77', '4.90'] };

describe('parseNominatimResults', () => {
  it('reads the place and its box, given by Nominatim as [south, north, west, east]', () => {
    expect(parseNominatimResults([lyon])).toEqual([{
      id: 1, displayName: 'Lyon, France', lat: 45.76, lon: 4.83, bbox: { south: 45.7, north: 45.8, west: 4.77, east: 4.9 },
    }]);
  });

  it('drops places without coordinates, and keeps a place without box', () => {
    const noBox = { ...lyon, boundingbox: undefined };
    expect(parseNominatimResults([{ ...lyon, lat: 'x' }, noBox])).toEqual([{ id: 1, displayName: 'Lyon, France', lat: 45.76, lon: 4.83 }]);
    expect(parseNominatimResults({ error: 'x' })).toEqual([]);
  });

  it('names the OSM object of the place', () => {
    expect(parseNominatimResults([{ ...lyon, osm_type: 'relation', osm_id: 120965 }])[0].osmRef).toBe('r120965');
    expect(parseNominatimResults([{ ...lyon, osm_type: 'postcode', osm_id: 3 }])[0].osmRef).toBeUndefined();
  });

  it('names the commune of the place, not its suburb', () => {
    expect(parseNominatimResults([{ ...lyon, address: { postcode: '78500', suburb: 'L\'Union', town: 'Sartrouville' } }])[0].commune).toBe('Sartrouville');
    expect(parseNominatimResults([{ ...lyon, address: { village: 'Le Mesnil-le-Roi', municipality: 'Saint-Germain-en-Laye' } }])[0].commune).toBe('Le Mesnil-le-Roi');
  });
});

describe('searchPlaces', () => {
  it('asks Nominatim with the query encoded', async () => {
    const fetchFn = vi.fn(async (_url: string) => new Response(JSON.stringify([lyon])));
    const places = await searchPlaces('Place Bellecour, Lyon', 3, fetchFn as unknown as typeof fetch);
    expect(places[0].displayName).toBe('Lyon, France');
    expect(fetchFn.mock.calls[0][0]).toContain('q=Place%20Bellecour%2C%20Lyon&limit=3');
  });

  it('asks for a postal code in France only', async () => {
    const fetchFn = vi.fn(async (_url: string) => new Response(JSON.stringify([lyon])));
    await searchPostalCode('78600', fetchFn as unknown as typeof fetch);
    expect(fetchFn.mock.calls[0][0]).toContain('postalcode=78600&countrycodes=fr');
  });

  it('asks for settlements by name and for a French postal code by five digits', async () => {
    const fetchFn = vi.fn(async (_url: string) => new Response(JSON.stringify([lyon])));
    await searchCommunes(' mesnil-le-roi ', fetchFn as unknown as typeof fetch);
    await searchCommunes('78600', fetchFn as unknown as typeof fetch);
    expect(fetchFn.mock.calls[0][0]).toContain('q=mesnil-le-roi&featureType=settlement');
    expect(fetchFn.mock.calls[1][0]).toContain('postalcode=78600&countrycodes=fr');
  });

  it('fails on an HTTP error', async () => {
    const fetchFn = vi.fn(async () => new Response('busy', { status: 429 }));
    await expect(searchPlaces('Lyon', 5, fetchFn as unknown as typeof fetch)).rejects.toThrow('429');
  });
});
