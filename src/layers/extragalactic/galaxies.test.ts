import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { discOrientation, morphologyCode } from './ExtragalacticLayer';
import { EQJ_TO_GAL, raDecToEquatorial } from '../../engine/frames';

describe('galaxy impostors', () => {
  it('maps morphology to shader types', () => {
    expect(morphologyCode('Sb')).toBe(0);
    expect(morphologyCode('SBc')).toBe(1);
    expect(morphologyCode('E')).toBe(2);
    expect(morphologyCode('Irr')).toBe(3);
    expect(morphologyCode('dSph')).toBe(4);
  });

  it('orients Andromeda ~75° from face-on with the major axis at PA 35°', () => {
    const q = discOrientation(10.6847, 41.269, 35, 0.32);
    const normal = new Vector3(0, 0, 1).applyQuaternion(q);
    const los = raDecToEquatorial(10.6847, 41.269, 1).applyMatrix3(EQJ_TO_GAL);
    const inc = (Math.acos(Math.abs(normal.dot(los))) * 180) / Math.PI;
    expect(inc).toBeGreaterThan(72);
    expect(inc).toBeLessThan(78);
    // Major axis lies in the plane of the sky
    const major = new Vector3(1, 0, 0).applyQuaternion(q);
    expect(Math.abs(major.dot(los))).toBeLessThan(1e-9);
  });

  it('keeps a face-on galaxy facing us', () => {
    const q = discOrientation(210.8, 54.35, 39, 0.98);
    const normal = new Vector3(0, 0, 1).applyQuaternion(q);
    const los = raDecToEquatorial(210.8, 54.35, 1).applyMatrix3(EQJ_TO_GAL);
    expect(Math.abs(normal.dot(los))).toBeGreaterThan(0.95);
  });
});
