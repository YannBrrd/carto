import { describe, it, expect } from 'vitest';
import { describeZones, zonesFromInput } from './zoneInput';
import { zonesToKml } from '../utils/kml';

const square = [[45.75, 4.83], [45.76, 4.83], [45.76, 4.84], [45.75, 4.84]];

describe('zonesFromInput', () => {
  it('makes a zone of each polygon, without its closing point', () => {
    const result = zonesFromInput({ polygons: [square, [...square.slice(0, 3), square[0]]] });
    if (!result.ok) throw new Error(result.message);
    expect(result.zones).toHaveLength(2);
    expect(result.zones[0]).toMatchObject({ type: 'Polygon', coordinates: square });
    expect(result.zones[1].coordinates).toHaveLength(3);
    expect(result.zones[0].bounds.getNorth()).toBe(45.76);
  });

  it('makes a rectangle of a bounding box', () => {
    const result = zonesFromInput({ bbox: { south: 45.75, west: 4.83, north: 45.76, east: 4.84 } });
    if (!result.ok) throw new Error(result.message);
    expect(result.zones[0].coordinates).toEqual([[45.75, 4.83], [45.76, 4.83], [45.76, 4.84], [45.75, 4.84]]);
  });

  it('reads a KML as the territory reader does', () => {
    const kml = zonesToKml([{ id: 'a', type: 'Polygon', coordinates: square }], { borderColor: '#000000' });
    const result = zonesFromInput({ kml });
    expect(result.ok && result.zones).toHaveLength(1);
    const refused = zonesFromInput({ kml: '<nope' });
    expect(refused).toMatchObject({ ok: false });
    expect(!refused.ok && refused.message).toContain('KML refusé');
  });

  it('refuses a flat polygon, wrong coordinates, an empty or inverted box and too many zones', () => {
    const cases = [
      { polygons: [[[45, 4], [45.1, 4], [45.2, 4]]] },
      { polygons: [[[45, 4], [45, 4], [45.1, 4.1]]] },
      { polygons: [[[95, 4], [45.1, 4], [45, 4.1]]] },
      { polygons: [[[45, 'x'], [45.1, 4], [45, 4.1]]] as unknown as number[][][] },
      { bbox: { south: 46, west: 4, north: 45, east: 5 } },
      { polygons: Array(6).fill(square) },
      { polygons: [] },
      {},
    ];
    for (const input of cases) expect(zonesFromInput(input).ok, JSON.stringify(input)).toBe(false);
  });
});

describe('describeZones', () => {
  it('names the zones after their position and gives their extent', () => {
    const result = zonesFromInput({ polygons: [square] });
    if (!result.ok) throw new Error(result.message);
    expect(describeZones(result.zones)[0]).toMatchObject({
      name: 'Zone 1', points: 4, bbox: { south: 45.75, west: 4.83, north: 45.76, east: 4.84 },
    });
  });
});
