import { describe, it, expect } from 'vitest';
import { OSM_CARTO_STYLE } from './defaultPresets';
import { OSM_CARTO_RULESET } from '../rules/defaultRules';
import { rulesetToRenderStyle } from '../rules/converter';

describe('OpenStreetMap preset', () => {
  // The colors of openstreetmap.org (OpenStreetMap Carto), not those of Maperitive
  it('has the road, building, water and land colors of OpenStreetMap Carto', () => {
    const { highway, building, natural, landuse } = OSM_CARTO_STYLE;
    expect(OSM_CARTO_STYLE.backgroundColor).toBe('#f2efe9');
    expect([highway.motorway, highway.primary, highway.secondary, highway.tertiary, highway.residential]
      .map(road => [road.color, road.strokeColor])).toEqual([
      ['#e892a2', '#dc2a67'], ['#fcd6a4', '#a06b00'], ['#f7fabf', '#707d05'], ['#ffffff', '#8f8f8f'], ['#ffffff', '#bbbbbb'],
    ]);
    expect(building.default).toMatchObject({ color: '#d9d0c9', strokeColor: '#b9a99c' });
    expect([natural.water.color, natural.wood.color, landuse.forest.color, landuse.residential.color])
      .toEqual(['#aad3df', '#add19e', '#add19e', '#e0dfdf']);
  });

  it('does not outline water, woods and forests', () => {
    for (const area of [OSM_CARTO_STYLE.natural.water, OSM_CARTO_STYLE.natural.wood, OSM_CARTO_STYLE.landuse.forest]) {
      expect(area.strokeColor).toBeUndefined();
    }
  });

  it('has the colors of the OpenStreetMap ruleset: the two built-in styles of that name agree', () => {
    const fromRules = rulesetToRenderStyle(OSM_CARTO_RULESET);
    expect(fromRules.backgroundColor).toBe(OSM_CARTO_STYLE.backgroundColor);
    for (const level of ['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'path', 'footway', 'cycleway'] as const) {
      expect(fromRules.highway[level].color, level).toBe(OSM_CARTO_STYLE.highway[level].color);
    }
    for (const level of ['motorway', 'primary', 'secondary', 'tertiary', 'residential'] as const) {
      expect(fromRules.highway[level].strokeColor, level).toBe(OSM_CARTO_STYLE.highway[level].strokeColor);
    }
    for (const type of ['default', 'residential', 'commercial', 'industrial', 'religious'] as const) {
      expect(fromRules.building[type], type).toMatchObject({ color: OSM_CARTO_STYLE.building[type].color, strokeColor: OSM_CARTO_STYLE.building[type].strokeColor });
    }
    for (const key of ['water', 'wood', 'grassland', 'beach'] as const) {
      expect(fromRules.natural[key], key).toMatchObject({ color: OSM_CARTO_STYLE.natural[key].color, opacity: 1 });
    }
    for (const key of ['residential', 'commercial', 'industrial', 'farmland'] as const) {
      expect(fromRules.landuse[key], key).toMatchObject({ color: OSM_CARTO_STYLE.landuse[key].color, opacity: 1 });
    }
    expect(fromRules.waterway.river.color).toBe(OSM_CARTO_STYLE.waterway.river.color);
  });

  it('does not tint the zone interior, so exports keep the preset colors', () => {
    expect(OSM_CARTO_STYLE.fillOpacity).toBe(0);
  });

  it('keeps building shadows', () => {
    expect(OSM_CARTO_STYLE.buildingShadows).not.toBe(false);
  });
});
