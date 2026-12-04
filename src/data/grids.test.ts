import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { ECL_TO_EQJ } from '../engine/frames';
import { GRID_IDS, gridDirection, gridLabels, gridSegments } from './grids';

const deg = (r: number) => (r * 180) / Math.PI;

describe('coordinate grids', () => {
  it('tilts the celestial pole from the ecliptic pole by the obliquity', () => {
    const pole = gridDirection('equatorial', 0, 90);
    expect(deg(pole.angleTo(new Vector3(0, 0, 1)))).toBeCloseTo(23.4393, 3);
    // The vernal equinox (RA 0h, Dec 0°) is ecliptic longitude 0.
    const equinox = gridDirection('equatorial', 0, 0);
    expect(equinox.x).toBeCloseTo(1, 9);
  });

  it('puts the galactic centre at RA 17h45.6m, Dec −28°56′', () => {
    const gc = gridDirection('galactic', 0, 0).applyMatrix3(ECL_TO_EQJ);
    const ra = (deg(Math.atan2(gc.y, gc.x)) + 360) % 360;
    const dec = deg(Math.asin(gc.z));
    expect(ra).toBeCloseTo(266.405, 2);
    expect(dec).toBeCloseTo(-28.936, 2);
  });

  it('builds unit-length segments with a separate equator', () => {
    for (const id of GRID_IDS) {
      const { minor, major } = gridSegments(id);
      expect(minor.length % 6).toBe(0);
      expect(major.length).toBe((360 / 2) * 6);
      for (let i = 0; i < minor.length; i += 3) {
        expect(Math.hypot(minor[i], minor[i + 1], minor[i + 2])).toBeCloseTo(1, 5);
      }
      // The ecliptic grid's equator lies in the ecliptic plane.
      if (id === 'ecliptic')
        for (let i = 2; i < major.length; i += 3) expect(Math.abs(major[i])).toBeLessThan(1e-6);
    }
  });

  it('labels right ascension in hours and latitudes with signs', () => {
    const eq = gridLabels('equatorial').map((l) => l.text);
    expect(eq).toContain('0h');
    expect(eq).toContain('22h');
    expect(eq).toContain('+60°');
    expect(eq).toContain('−30°');
    expect(eq).toContain('Celestial equator');
    expect(gridLabels('galactic').map((l) => l.text)).toContain('Galactic centre');
    expect(new Set(gridLabels('ecliptic').map((l) => l.id)).size).toBe(gridLabels('ecliptic').length);
  });
});
