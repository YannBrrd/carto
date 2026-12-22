import { describe, it, expect, vi } from 'vitest';
import { confirmLosingZones } from './closeGuard';

describe('confirmLosingZones', () => {
  it('asks nothing when there is no zone to lose', () => {
    const ask = vi.fn(() => 1);
    expect(confirmLosingZones(false, ask)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('closes only on the explicit choice; Escape and Enter keep the zones', () => {
    expect(confirmLosingZones(true, () => 0)).toBe(true);
    expect(confirmLosingZones(true, options => options.defaultId!)).toBe(false);
    expect(confirmLosingZones(true, options => options.cancelId!)).toBe(false);
  });
});
