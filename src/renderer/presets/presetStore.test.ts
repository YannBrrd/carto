import { describe, it, expect, beforeEach } from 'vitest';
import { presetStyle, saveCustomPresets, saveFontSettings } from './presetStore';
import { DEFAULT_PRESETS } from './defaultPresets';

describe('presetStyle', () => {
  beforeEach(() => localStorage.clear());

  it('gives the style of a built-in preset, with the saved font settings', () => {
    const builtIn = DEFAULT_PRESETS[0];
    saveFontSettings({ fontFamily: 'Inter', fontBold: true, roads: 13, areas: 15 });
    const result = presetStyle(builtIn.id);
    expect(result.ok && result.style.fontSize).toMatchObject({ fontFamily: 'Inter', fontBold: true, roads: 13, areas: 15 });
    // The preset itself is left as it is
    expect(builtIn.style.fontSize?.fontFamily).not.toBe('Inter');
  });

  it('finds a saved preset, and lists the styles of an unknown one', () => {
    const style = structuredClone(DEFAULT_PRESETS[0].style);
    saveCustomPresets([{ id: 'custom-1', name: 'Mon style', style, isBuiltIn: false }]);
    expect(presetStyle('custom-1').ok).toBe(true);
    const unknown = presetStyle('nope');
    expect(!unknown.ok && unknown.message).toContain('custom-1');
  });
});
