/**
 * Features an AI client can recolor (carto_find_features, carto_recolor): the editable
 * features of the loaded data (editableFeatures), with their kind, name and zone
 */

import { ElementCategory, Zone } from '../types';
import { collectFeatures, editableFeatures } from '../utils/features';
import { isPointInPolygon } from '../utils/geometry';

export interface FeatureQuery {
  category?: ElementCategory;
  /** Style key of the feature: road level (primary, residential...), building type, water... */
  kind?: string;
  /** Part of its name, case and accents ignored */
  name?: string;
  /** Only the features in a zone (default true) */
  insideZones?: boolean;
  /** Only these features (override keys: way id, or minus the relation id) */
  ids?: number[];
}

export interface FoundFeature {
  id: number;
  category: ElementCategory;
  kind: string;
  name?: string;
  center: { lat: number; lon: number };
  /** Zone the feature is in, by its center; null outside every zone */
  zoneId: string | null;
}

const folded = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export function findFeatures(osmData: unknown, zones: Zone[], query: FeatureQuery = {}): FoundFeature[] {
  if (!osmData) return [];
  const features = collectFeatures(osmData as Parameters<typeof collectFeatures>[0]);
  const editable = editableFeatures(features);
  const all = [
    ...Object.values(features.landuse).flat(),
    ...Object.values(features.natural).flat(),
    ...Object.values(features.building).flat(),
    ...Object.values(features.highway).flat(),
    ...Object.values(features.waterway).flat(),
  ];
  const ids = query.ids ? new Set(query.ids) : null;
  const name = query.name ? folded(query.name) : null;
  const insideZones = query.insideZones ?? true;

  const found: FoundFeature[] = [];
  const seen = new Set<number>();
  for (const feature of all) {
    const edit = editable.get(feature.id);
    if (!edit || seen.has(feature.id)) continue;
    seen.add(feature.id);
    if (ids && !ids.has(feature.id)) continue;
    if (query.category && edit.category !== query.category) continue;
    if (query.kind && feature.key !== query.kind) continue;
    const featureName = feature.tags.name;
    if (name && !(featureName && folded(featureName).includes(name))) continue;
    const zone = zones.find(candidate => candidate.coordinates.length >= 3 && isPointInPolygon(edit.center, candidate.coordinates));
    if (insideZones && !zone) continue;
    found.push({
      id: feature.id,
      category: edit.category,
      kind: feature.key,
      ...(featureName ? { name: featureName } : {}),
      center: edit.center,
      zoneId: zone?.id ?? null,
    });
  }
  return found;
}
