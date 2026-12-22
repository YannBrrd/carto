import { describe, it, expect, vi } from 'vitest';
import L from 'leaflet';
import { act, renderHook } from '@testing-library/react';
import { useColorEditing } from './useColorEditing';
import { ColorEditMode, Zone } from '../types';

// Two buildings, each inside its own zone, and one outside both
const square = (id: number, lat: number, lon: number) => [
  { type: 'node', id: id * 10 + 1, lat, lon },
  { type: 'node', id: id * 10 + 2, lat, lon: lon + 0.0002 },
  { type: 'node', id: id * 10 + 3, lat: lat + 0.0002, lon: lon + 0.0002 },
  { type: 'node', id: id * 10 + 4, lat: lat + 0.0002, lon },
  { type: 'way', id, nodes: [id * 10 + 1, id * 10 + 2, id * 10 + 3, id * 10 + 4, id * 10 + 1], tags: { building: 'yes' } },
];
const osmData = { elements: [...square(1, 48.8501, 2.3501), ...square(2, 48.8601, 2.3601), ...square(3, 48.8701, 2.3701)] };

const zone = (id: string, lat: number, lon: number): Zone => ({
  id,
  type: 'Polygon',
  coordinates: [[lat, lon], [lat, lon + 0.001], [lat + 0.001, lon + 0.001], [lat + 0.001, lon]],
  bounds: null as never,
});
const zones = [zone('zone-a', 48.85, 2.35), zone('zone-b', 48.86, 2.36)];

const mode: ColorEditMode = { active: true, selectedColor: '#ff0000', selectedCategory: 'building', selectionMode: 'click' };

describe('useColorEditing click', () => {
  it('ties the override to the zone that contains the feature, whatever the active zone', () => {
    const apply = vi.fn();
    const { result } = renderHook(() => useColorEditing(null, osmData, zones, mode, apply));

    expect(result.current.handleElementClick(2, 'building')).toBe(true);
    expect(apply).toHaveBeenLastCalledWith([{ id: 2, category: 'building', zoneId: 'zone-b' }], '#ff0000');
    expect(result.current.handleElementClick(1, 'building')).toBe(true);
    expect(apply).toHaveBeenLastCalledWith([{ id: 1, category: 'building', zoneId: 'zone-a' }], '#ff0000');
  });

  it('leaves a feature outside every zone alone', () => {
    const apply = vi.fn();
    const { result } = renderHook(() => useColorEditing(null, osmData, zones, mode, apply));
    expect(result.current.handleElementClick(3, 'building')).toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe('useColorEditing polygon', () => {
  it('recolors every feature of the polygon in one change', () => {
    const apply = vi.fn();
    const map = L.map(document.createElement('div'), { center: [48.86, 2.36], zoom: 14 });
    renderHook(() => useColorEditing(map, osmData, zones, { ...mode, selectionMode: 'polygon' }, apply));
    const corners: L.LatLngTuple[] = [[48.84, 2.34], [48.84, 2.38], [48.88, 2.38], [48.88, 2.34], [48.84, 2.34]];
    for (const corner of corners) {
      act(() => { map.fire('click', { latlng: L.latLng(corner), originalEvent: { ctrlKey: false } }); });
    }
    expect(apply.mock.calls).toEqual([[[
      { id: 1, category: 'building', zoneId: 'zone-a' },
      { id: 2, category: 'building', zoneId: 'zone-b' },
    ], '#ff0000']]);
    map.remove();
  });
});
