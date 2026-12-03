import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { EQJ_TO_GAL, raDecToEquatorial } from '../engine/frames';
import { boundarySegments, figureSegments, figureStars, isConstellationData } from './constellations';

const CONS = [
  { id: 'Tri', name: 'Triangulum', en: 'Triangle', lines: [[1, 2, 3, 1]] },
  { id: 'Xxx', name: 'Test', en: '', lines: [[4, 99], [5]] },
];

describe('constellation geometry', () => {
  it('turns figure polylines into index pairs, skipping stars outside the catalogue', () => {
    expect([...figureSegments(CONS, 10)]).toEqual([1, 2, 2, 3, 3, 1]);
    expect([...figureSegments(CONS, 200)]).toEqual([1, 2, 2, 3, 3, 1, 4, 99]);
    expect(figureStars(CONS, 10).map((a) => [...a])).toEqual([
      [1, 2, 3],
      [4, 5],
    ]);
  });

  it('boundary polylines become galactic unit-vector segments', () => {
    const seg = boundarySegments([
      [10, 20, 11, 20, 12, 20],
      [0, -89, 0, -80],
    ]);
    expect(seg.length).toBe(3 * 6);
    for (let k = 0; k < seg.length; k += 3)
      expect(Math.hypot(seg[k], seg[k + 1], seg[k + 2])).toBeCloseTo(1, 5);
    const want = raDecToEquatorial(11, 20, 1, new Vector3()).applyMatrix3(EQJ_TO_GAL);
    expect(new Vector3(seg[3], seg[4], seg[5]).distanceTo(want)).toBeLessThan(1e-6);
    expect(new Vector3(seg[6], seg[7], seg[8]).distanceTo(want)).toBeLessThan(1e-6);
  });

  it('validates the data file shape', () => {
    expect(isConstellationData({ v: 1, constellations: [], boundaries: [] })).toBe(true);
    expect(isConstellationData({ v: 1 })).toBe(false);
    expect(isConstellationData(null)).toBe(false);
  });
});
