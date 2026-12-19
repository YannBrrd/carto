import { describe, it, expect } from 'vitest';
import L from 'leaflet';
import { findFeatures } from './featureQuery';
import { Zone } from '../types';

const osmData = {
  elements: [
    { type: 'node', id: 1, lat: 48, lon: 2 },
    { type: 'node', id: 2, lat: 48, lon: 2.004 },
    { type: 'node', id: 3, lat: 48.002, lon: 2.004 },
    { type: 'node', id: 4, lat: 49, lon: 3 },
    { type: 'node', id: 5, lat: 49, lon: 3.004 },
    { type: 'way', id: 1, nodes: [1, 2], tags: { highway: 'residential', name: 'Rue de l’Église' } },
    { type: 'way', id: 2, nodes: [1, 2], tags: { highway: 'primary', name: 'Avenue Foch' } },
    { type: 'way', id: 3, nodes: [1, 2, 3, 1], tags: { landuse: 'forest' } },
    { type: 'way', id: 6, nodes: [4, 5], tags: { highway: 'residential', name: 'Rue lointaine' } },
    { type: 'way', id: 7, nodes: [1, 2], tags: { railway: 'rail' } },
  ],
};

const zone: Zone = {
  id: 'zone-a',
  type: 'Polygon',
  coordinates: [[47.99, 1.99], [47.99, 2.01], [48.01, 2.01], [48.01, 1.99]],
  bounds: L.latLngBounds([47.99, 1.99], [48.01, 2.01]),
};

describe('findFeatures', () => {
  it('lists the recolorable features inside the zones, with kind, name and zone', () => {
    const found = findFeatures(osmData, [zone]);
    expect(found.map(feature => feature.id).sort()).toEqual([1, 2, 3]);
    expect(found.find(feature => feature.id === 1)).toMatchObject({
      category: 'highway', kind: 'residential', name: 'Rue de l’Église', zoneId: 'zone-a',
    });
    expect(found.find(feature => feature.id === 3)).toMatchObject({ category: 'natural', kind: 'forest' });
  });

  it('gives the features outside the zones when asked', () => {
    const outside = findFeatures(osmData, [zone], { insideZones: false }).find(feature => feature.id === 6);
    expect(outside?.zoneId).toBeNull();
  });

  it('filters by category, kind, name (case and accents ignored) and ids', () => {
    expect(findFeatures(osmData, [zone], { category: 'natural' }).map(f => f.id)).toEqual([3]);
    expect(findFeatures(osmData, [zone], { kind: 'primary' }).map(f => f.id)).toEqual([2]);
    expect(findFeatures(osmData, [zone], { name: 'eglise' }).map(f => f.id)).toEqual([1]);
    expect(findFeatures(osmData, [zone], { ids: [2, 3] }).map(f => f.id).sort()).toEqual([2, 3]);
  });

  it('gives nothing without data', () => {
    expect(findFeatures(null, [zone])).toEqual([]);
  });
});
