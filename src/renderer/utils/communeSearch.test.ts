import { describe, it, expect, vi } from 'vitest';
import { parseGeoCommunes, suggestCommunes } from './communeSearch';

const sartrouville = {
  nom: 'Sartrouville', code: '78586', codesPostaux: ['78500'],
  bbox: { type: 'Polygon', coordinates: [[[2.142555, 48.920288], [2.20627, 48.920288], [2.20627, 48.954563], [2.142555, 48.954563], [2.142555, 48.920288]]] },
};

describe('parseGeoCommunes', () => {
  it('gives the name, the postal codes, the bounds and an id from the INSEE code', () => {
    expect(parseGeoCommunes([sartrouville])).toEqual([{
      id: 0, displayName: 'Sartrouville, 78500', commune: 'Sartrouville', osmRef: 'c78586',
      lat: (48.920288 + 48.954563) / 2, lon: (2.142555 + 2.20627) / 2,
      bbox: { south: 48.920288, north: 48.954563, west: 2.142555, east: 2.20627 },
    }]);
  });

  it('reads the codes of Corsica', () => {
    expect(parseGeoCommunes([{ ...sartrouville, code: '2A004' }])[0].osmRef).toBe('c2A004');
  });

  it('drops what has no name, no valid code or no bounds, and anything that is not a list', () => {
    expect(parseGeoCommunes([{ ...sartrouville, nom: 3 }, { ...sartrouville, code: '../x' }, { ...sartrouville, bbox: undefined },
      { ...sartrouville, bbox: { coordinates: [[[2, 'a'], [2, 48], [3, 48], [3, 49]]] } }])).toEqual([]);
    expect(parseGeoCommunes({ message: 'error' })).toEqual([]);
  });
});

describe('suggestCommunes', () => {
  const answering = () => vi.fn(async (_url: string) => new Response(JSON.stringify([sartrouville])));

  it('asks by name, the most populated first', async () => {
    const fetchFn = answering();
    expect(await suggestCommunes(' sartrou ', fetchFn as unknown as typeof fetch)).toHaveLength(1);
    expect(fetchFn.mock.calls[0][0]).toBe('https://geo.api.gouv.fr/communes?nom=sartrou&fields=nom,code,codesPostaux,bbox&boost=population&limit=6');
  });

  it('asks by postal code for five digits', async () => {
    const fetchFn = answering();
    await suggestCommunes('78600', fetchFn as unknown as typeof fetch);
    expect(fetchFn.mock.calls[0][0]).toContain('codePostal=78600&');
  });

  it('asks nothing for one letter or an unfinished postal code', async () => {
    const fetchFn = answering();
    expect(await suggestCommunes('s', fetchFn as unknown as typeof fetch)).toEqual([]);
    expect(await suggestCommunes('786', fetchFn as unknown as typeof fetch)).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fails on an HTTP error', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 503 }));
    await expect(suggestCommunes('sartrou', fetchFn as unknown as typeof fetch)).rejects.toThrow('HTTP 503');
  });
});
