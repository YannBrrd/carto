import { describe, it, expect } from 'vitest';
import L from 'leaflet';
import { mergeZoneRings, importedZoneState } from './zoneUtils';
import { Zone } from '../types';

const square = (id: string, south: number, west: number, size: number): Zone => ({
  id,
  type: 'Rectangle',
  coordinates: [[south, west], [south, west + size], [south + size, west + size], [south + size, west]],
});

describe('mergeZoneRings', () => {
  it('merges overlapping zones into one outline, as [lat, lng] rings', () => {
    const rings = mergeZoneRings([square('a', 0, 0, 2), square('b', 1, 1, 2)]);
    expect(rings).toHaveLength(1);
    const lats = rings[0].map(([lat]) => lat);
    expect(Math.min(...lats)).toBe(0);
    expect(Math.max(...lats)).toBe(3);
  });

  it('keeps one outline per separate zone', () => {
    expect(mergeZoneRings([square('a', 0, 0, 1), square('b', 5, 5, 1)])).toHaveLength(2);
  });

  it('ignores zones without at least three points', () => {
    expect(mergeZoneRings([{ id: 'a', type: 'Polygon', coordinates: [[0, 0], [1, 1]] }])).toEqual([]);
  });
});

describe('importedZoneState', () => {
  const withBounds = (zone: Zone): Zone => ({ ...zone, bounds: L.latLngBounds(zone.coordinates.map(([lat, lng]) => L.latLng(lat, lng))) });

  it('replaces the zones with the imported ones, none active, the context around all of them', () => {
    const state = importedZoneState([withBounds(square('kml-zone-1', 0, 0, 1)), withBounds(square('kml-zone-2', 2, 2, 1))]);
    expect(state.zones.map(zone => zone.coordinates)).toEqual([square('a', 0, 0, 1).coordinates, square('b', 2, 2, 1).coordinates]);
    expect(state.activeZoneId).toBeNull();
    expect(state.contextBoundsLocked).toBe(false);
    expect(state.contextBounds.contains(L.latLngBounds([0, 0], [3, 3]))).toBe(true);
  });

  it('gives fresh ids, so the overrides of the replaced zones go even when the same file is opened again', () => {
    const file = [withBounds(square('kml-zone-1', 0, 0, 1))];
    const [first, second] = [importedZoneState(file), importedZoneState(file)];
    expect(first.zones[0].id).not.toBe('kml-zone-1');
    expect(first.zones[0].id).not.toBe(second.zones[0].id);
  });
});
