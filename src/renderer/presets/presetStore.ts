/**
 * Styles saved in the application: custom presets and font settings (localStorage), shared by
 * the application and the hidden windows of the batch exports (same origin, same storage)
 */

import { RenderStyle, StylePreset } from '../types';
import { DEFAULT_PRESETS } from './defaultPresets';
import { migrateStyle } from './migrateStyle';

const STORAGE_KEY = 'carto-custom-styles';
const FONT_SETTINGS_KEY = 'carto-font-settings';

// Load custom presets from localStorage
export function loadCustomPresets(): StylePreset[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const presets: StylePreset[] = JSON.parse(stored);
      // Migrate each preset's style to ensure new properties exist
      return presets.map(preset => ({
        ...preset,
        style: migrateStyle(preset.style)
      }));
    }
  } catch (error) {
    console.error('Error loading custom presets:', error);
  }
  return [];
}

// Save custom presets to localStorage
export function saveCustomPresets(presets: StylePreset[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch (error) {
    console.error('Error saving custom presets:', error);
  }
}

// Font settings type
export interface FontSettings {
  fontFamily: string;
  fontBold: boolean;
  roads: number;
  areas: number;
}

// Load font settings from localStorage
export function loadFontSettings(): FontSettings | null {
  try {
    const stored = localStorage.getItem(FONT_SETTINGS_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch (error) {
    console.error('Error loading font settings:', error);
  }
  return null;
}

// Save font settings to localStorage
export function saveFontSettings(settings: FontSettings) {
  try {
    localStorage.setItem(FONT_SETTINGS_KEY, JSON.stringify(settings));
  } catch (error) {
    console.error('Error saving font settings:', error);
  }
}

// Apply saved font settings to a style
export function applyFontSettings(style: RenderStyle, settings: FontSettings | null): RenderStyle {
  if (!settings) return style;
  return {
    ...style,
    fontSize: {
      ...style.fontSize,
      fontFamily: settings.fontFamily,
      fontBold: settings.fontBold,
      roads: settings.roads,
      areas: settings.areas,
    }
  };
}

/** Style of a preset, built-in or saved, with the saved font settings, as the application applies it */
export function presetStyle(presetId: string): { ok: true; style: RenderStyle } | { ok: false; message: string } {
  const presets = [...DEFAULT_PRESETS, ...loadCustomPresets()];
  const preset = presets.find(candidate => candidate.id === presetId);
  if (!preset) return { ok: false, message: `Style inconnu : ${presetId}. Styles : ${presets.map(candidate => candidate.id).join(', ')}.` };
  return { ok: true, style: applyFontSettings(structuredClone(preset.style), loadFontSettings()) };
}
