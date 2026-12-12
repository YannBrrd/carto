import { describe, it, expect } from 'vitest';
import { assembleRings, resolveMultipolygons, buildNodeMap, simplifyRingIndices } from './geometry';

describe('assembleRings', () => {
  it('keeps a closed way as a ring', () => {
    expect(assembleRings([[1, 2, 3, 1]])).toEqual([[1, 2, 3, 1]]);
  });

  it('joins open ways that share their end nodes into a ring', () => {
    expect(assembleRings([[1, 2, 3], [3, 4, 1]])).toEqual([[1, 2, 3, 4, 1]]);
  });

  it('reverses ways drawn in the other direction', () => {
    expect(assembleRings([[1, 2, 3], [1, 4, 3]])).toEqual([[1, 2, 3, 4, 1]]);
    expect(assembleRings([[1, 2, 3], [5, 1], [3, 4, 5]])).toEqual([[1, 2, 3, 4, 5, 1]]);
  });

  it('builds several rings from unordered ways', () => {
    expect(assembleRings([[1, 2], [10, 11], [2, 3, 1], [11, 12, 10]])).toEqual([[1, 2, 3, 1], [10, 11, 12, 10]]);
  });

  it('drops the ways that cannot be closed into a ring', () => {
    expect(assembleRings([[1, 2, 3], [3, 4], [10, 11, 12, 10]])).toEqual([[10, 11, 12, 10]]);
  });

  it('ignores degenerate ways', () => {
    expect(assembleRings([[], [1], [1, 1]])).toEqual([]);
  });
});

describe('resolveMultipolygons', () => {
  // Square 1-2-3-4 split into two open outer ways, with a closed inner way 5-6-7
  const data = {
    elements: [
      { type: 'node', id: 1, lat: 0, lon: 0 },
      { type: 'node', id: 2, lat: 0, lon: 10 },
      { type: 'node', id: 3, lat: 10, lon: 10 },
      { type: 'node', id: 4, lat: 10, lon: 0 },
      { type: 'node', id: 5, lat: 2, lon: 2 },
      { type: 'node', id: 6, lat: 2, lon: 4 },
      { type: 'node', id: 7, lat: 4, lon: 4 },
      { type: 'way', id: 10, nodes: [1, 2, 3] },
      { type: 'way', id: 11, nodes: [3, 4, 1] },
      { type: 'way', id: 12, nodes: [5, 6, 7, 5] },
      {
        type: 'relation', id: 20, tags: { type: 'multipolygon', natural: 'water' },
        members: [
          { type: 'way', ref: 11, role: 'outer' },
          { type: 'way', ref: 10, role: '' },
          { type: 'way', ref: 12, role: 'inner' },
        ],
      },
    ],
  };

  it('assembles the outer and inner rings of a multipolygon from its member ways', () => {
    const [mp] = resolveMultipolygons(data, buildNodeMap(data));
    expect(mp.id).toBe(20);
    expect(mp.outer).toEqual([[[10, 10], [10, 0], [0, 0], [0, 10], [10, 10]]]);
    expect(mp.inner).toEqual([[[2, 2], [2, 4], [4, 4], [2, 2]]]);
  });

  it('ignores multipolygons whose outer ways are missing', () => {
    const partial = { elements: data.elements.filter(el => el.id !== 10) };
    expect(resolveMultipolygons(partial, buildNodeMap(partial))).toEqual([]);
  });
});

describe('simplifyRingIndices', () => {
  // Square of side 100 with a point every 10 units along each side, slightly off the line
  const noisySquare = () => {
    const points: { x: number; y: number }[] = [];
    for (let i = 0; i < 10; i++) points.push({ x: i * 10, y: i % 2 ? 0.5 : 0 });
    for (let i = 0; i < 10; i++) points.push({ x: 100, y: i * 10 });
    for (let i = 0; i < 10; i++) points.push({ x: 100 - i * 10, y: 100 });
    for (let i = 0; i < 10; i++) points.push({ x: 0, y: 100 - i * 10 });
    return points;
  };

  it('keeps the corners and drops the points within the tolerance of the outline', () => {
    expect(simplifyRingIndices(noisySquare(), 2)).toEqual([0, 10, 20, 30]);
  });

  it('keeps a point farther than the tolerance', () => {
    const points = noisySquare();
    points[5] = { x: 50, y: -5 };
    expect(simplifyRingIndices(points, 2)).toContain(5);
  });

  it('keeps at least a triangle, whatever the tolerance', () => {
    const kept = simplifyRingIndices(noisySquare(), 1000);
    expect(kept).toHaveLength(3);
    expect(new Set(kept).size).toBe(3);
  });

  it('leaves a triangle as it is', () => {
    expect(simplifyRingIndices([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], 5)).toEqual([0, 1, 2]);
  });

  it('handles a ring of many thousands of points without overflowing the stack', () => {
    const circle = Array.from({ length: 50000 }, (_, i) => ({ x: Math.cos(i / 50000 * 2 * Math.PI) * 1e4, y: Math.sin(i / 50000 * 2 * Math.PI) * 1e4 }));
    const kept = simplifyRingIndices(circle, 2);
    expect(kept.length).toBeGreaterThan(3);
    expect(kept.length).toBeLessThan(1000);
  });
});
