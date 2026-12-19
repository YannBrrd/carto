import { describe, it, expect } from 'vitest';
import { applyStylePatch } from './stylePatch';
import { MAPS_STYLE, DEFAULT_PRESETS } from '../presets/defaultPresets';

const style = structuredClone(MAPS_STYLE);

describe('applyStylePatch', () => {
  it('merges nested changes, normalizes colors and lists what changed', () => {
    const result = applyStylePatch(style, { backgroundColor: 'rgb(255, 0, 0)', highway: { primary: { color: 'navy', widthScale: 2 } } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.style.backgroundColor).toBe('#ff0000');
    expect(result.style.highway.primary.color).toBe('#000080');
    expect(result.style.highway.primary.widthScale).toBe(2);
    // The rest is kept
    expect(result.style.highway.residential).toEqual(style.highway.residential);
    expect(result.changed).toEqual(['backgroundColor', 'highway.primary.color', 'highway.primary.widthScale']);
    // The style given is left as it is
    expect(style.backgroundColor).toBe(MAPS_STYLE.backgroundColor);
  });

  it('refuses unknown fields, wrong types and wrong colors, with their path', () => {
    expect(applyStylePatch(style, { highway: { primary: { colour: '#fff' } } })).toEqual({ ok: false, message: 'highway.primary.colour : champ inconnu du style.' });
    expect(applyStylePatch(style, { borderWidth: '3' })).toMatchObject({ ok: false, message: expect.stringContaining('borderWidth : nombre') });
    expect(applyStylePatch(style, { highway: 'red' })).toMatchObject({ ok: false, message: expect.stringContaining('highway : objet') });
    expect(applyStylePatch(style, { interiorColor: 'pas une couleur' })).toMatchObject({ ok: false, message: expect.stringContaining('couleur invalide') });
    expect(applyStylePatch(style, {})).toEqual({ ok: false, message: 'Aucun changement.' });
  });

  it('sets the optional fields of a feature style, and checks line styles', () => {
    const result = applyStylePatch(style, { highway: { residential: { widthScale: 1.5, lineStyle: 'dash' } } });
    expect(result.ok && result.style.highway.residential).toMatchObject({ widthScale: 1.5, lineStyle: 'dash' });
    expect(applyStylePatch(style, { highway: { residential: { lineStyle: 'zigzag' } } })).toMatchObject({ ok: false, message: expect.stringContaining('dashdot') });
    expect(applyStylePatch(style, { labels: { haloColor: 'white' } }).ok).toBe(true);
  });

  it('sets an optional field the current style lacks but the Maps style has', () => {
    const osm = structuredClone(DEFAULT_PRESETS.find(preset => preset.id === 'osm-carto')!.style);
    const optional = Object.keys(MAPS_STYLE).find(key => !(key in osm) && typeof (MAPS_STYLE as any)[key] === 'boolean');
    if (!optional) return;
    expect(applyStylePatch(osm, { [optional]: true }).ok).toBe(true);
  });
});
