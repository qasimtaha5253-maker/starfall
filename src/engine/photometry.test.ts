import { describe, expect, it } from 'vitest';
import {
  apparentMagnitude,
  bvToRgb,
  lambertPhase,
  pointSpriteForMagnitude,
  reflectedMagnitude,
  SUN_ABSOLUTE_MAG,
} from './photometry';
import { METERS_PER_AU, METERS_PER_LY, METERS_PER_PC } from './units';

const KM = 1000;

describe('photometry', () => {
  it('distance modulus: absolute magnitude at 10 pc', () => {
    expect(apparentMagnitude(4.83, 10 * METERS_PER_PC)).toBeCloseTo(4.83, 9);
    // Sirius: M = 1.42 at 8.6 ly → m ≈ −1.46
    expect(apparentMagnitude(1.42, 8.6 * METERS_PER_LY)).toBeCloseTo(-1.46, 1);
    // The Sun seen from 1 AU
    expect(apparentMagnitude(SUN_ABSOLUTE_MAG, METERS_PER_AU)).toBeCloseTo(-26.74, 1);
  });

  it('Lambert phase function', () => {
    expect(lambertPhase(0)).toBeCloseTo(1, 12);
    expect(lambertPhase(Math.PI)).toBeCloseTo(0, 12);
    expect(lambertPhase(Math.PI / 2)).toBeCloseTo(1 / Math.PI, 12);
  });

  it('reproduces known planet magnitudes', () => {
    // Jupiter at opposition: ≈ −2.7
    const jup = reflectedMagnitude(71_492 * KM, 0.538, 5.2 * METERS_PER_AU, 4.2 * METERS_PER_AU, 0);
    expect(jup).toBeGreaterThan(-3.0);
    expect(jup).toBeLessThan(-2.4);
    // Venus near greatest brilliancy: ≈ −4.6
    const ven = reflectedMagnitude(
      6_051.8 * KM,
      0.689,
      0.72 * METERS_PER_AU,
      0.43 * METERS_PER_AU,
      (120 * Math.PI) / 180,
    );
    expect(ven).toBeGreaterThan(-4.9);
    expect(ven).toBeLessThan(-4.2);
    // Full Moon: ≈ −12.7
    const moon = reflectedMagnitude(1_737.4 * KM, 0.12, METERS_PER_AU, 384_400 * KM, 0);
    expect(moon).toBeGreaterThan(-13.2);
    expect(moon).toBeLessThan(-12.2);
  });

  it('point sprites grow monotonically with brightness', () => {
    let prev = pointSpriteForMagnitude(10);
    for (let m = 9; m >= -27; m--) {
      const s = pointSpriteForMagnitude(m);
      expect(s.size * s.alpha * s.intensity).toBeGreaterThanOrEqual(prev.size * prev.alpha * prev.intensity);
      prev = s;
    }
  });

  it('maps B−V colour to blackbody-ish RGB', () => {
    const blue = bvToRgb(-0.3); // hot O/B star
    const sun = bvToRgb(0.65);
    const red = bvToRgb(1.8); // M star
    expect(blue[2]).toBeGreaterThan(blue[0]);
    expect(red[0]).toBeGreaterThan(red[2]);
    expect(sun[0]).toBeGreaterThan(0.9);
  });
});
