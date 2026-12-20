/**
 * Changes of an AI client to the style (carto_set_style): a partial RenderStyle merged into the
 * current one. Every field must be one the style has (or the Maps style, for optional fields),
 * with the same type; colors must be colors. A wrong patch is refused as a whole, with its path.
 */

import { RenderStyle } from '../types';
import { MAPS_STYLE } from '../presets/defaultPresets';
import { normalizeColor, sanitizeStyle } from '../utils/colors';

export type StylePatchResult = { ok: true; style: RenderStyle; changed: string[] } | { ok: false; message: string };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const typeOf = (value: unknown) => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

const isColorField = (key: string) => /colou?r$/i.test(key) || key === 'color';

// Optional fields of a feature style (an object with a color and an opacity) and of the labels
const FEATURE_FIELDS: Record<string, unknown> = { strokeColor: '', widthScale: 1, lineStyle: 'solid', casingLineStyle: 'solid', casingOpacity: 1 };
const LABEL_FIELDS: Record<string, unknown> = { roadColor: '', areaColor: '', waterColor: '', forestColor: '', houseNumberColor: '', haloColor: '' };
const LINE_STYLES = ['solid', 'dot', 'dash', 'dashlong', 'dashdot', 'dashdotdot', 'none'];

class PatchError extends Error {}

function merge(current: unknown, reference: unknown, patch: unknown, path: string, changed: string[]): unknown {
  if (!isObject(patch)) throw new PatchError(`${path || 'style'} : objet attendu.`);
  const base = isObject(current) ? current : {};
  let known: Record<string, unknown> = { ...(isObject(reference) ? reference : {}), ...base };
  if ('color' in known && 'opacity' in known) known = { ...FEATURE_FIELDS, ...known };
  if (path === 'labels') known = { ...LABEL_FIELDS, ...known };
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const fieldPath = path ? `${path}.${key}` : key;
    if (!(key in known)) throw new PatchError(`${fieldPath} : champ inconnu du style.`);
    const expected = known[key];
    if (isObject(expected)) {
      result[key] = merge(base[key], isObject(reference) ? reference[key] : undefined, value, fieldPath, changed);
      continue;
    }
    if (typeOf(value) !== typeOf(expected)) {
      throw new PatchError(`${fieldPath} : ${typeOf(expected) === 'number' ? 'nombre' : typeOf(expected) === 'boolean' ? 'booléen' : 'texte'} attendu.`);
    }
    if (typeof value === 'string' && isColorField(key) && !normalizeColor(value)) {
      throw new PatchError(`${fieldPath} : couleur invalide (${value}).`);
    }
    if ((key === 'lineStyle' || key === 'casingLineStyle') && !LINE_STYLES.includes(value as string)) {
      throw new PatchError(`${fieldPath} : ${LINE_STYLES.join(', ')} attendu.`);
    }
    if (typeof value === 'number' && !Number.isFinite(value)) throw new PatchError(`${fieldPath} : nombre attendu.`);
    result[key] = value;
    changed.push(fieldPath);
  }
  return result;
}

export function applyStylePatch(style: RenderStyle, patch: unknown): StylePatchResult {
  const changed: string[] = [];
  try {
    const merged = merge(style, MAPS_STYLE, patch, '', changed) as unknown as RenderStyle;
    if (changed.length === 0) return { ok: false, message: 'Aucun changement.' };
    return { ok: true, style: sanitizeStyle(merged), changed };
  } catch (error) {
    if (error instanceof PatchError) return { ok: false, message: error.message };
    throw error;
  }
}
