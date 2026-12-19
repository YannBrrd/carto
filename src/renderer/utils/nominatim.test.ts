import { describe, it, expect, vi } from 'vitest';
import { parseNominatimResults, searchPlaces } from './nominatim';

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
});

describe('searchPlaces', () => {
  it('asks Nominatim with the query encoded', async () => {
    const fetchFn = vi.fn(async (_url: string) => new Response(JSON.stringify([lyon])));
    const places = await searchPlaces('Place Bellecour, Lyon', 3, fetchFn as unknown as typeof fetch);
    expect(places[0].displayName).toBe('Lyon, France');
    expect(fetchFn.mock.calls[0][0]).toContain('q=Place%20Bellecour%2C%20Lyon&limit=3');
  });

  it('fails on an HTTP error', async () => {
    const fetchFn = vi.fn(async () => new Response('busy', { status: 429 }));
    await expect(searchPlaces('Lyon', 5, fetchFn as unknown as typeof fetch)).rejects.toThrow('429');
  });
});
