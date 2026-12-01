import { describe, expect, it } from 'vitest';
import {
  blackbodyRgb,
  bolometricCorrection,
  stellarRadius,
  SUN_RADIUS_M,
  temperatureFromColor,
  temperatureFromSpectralType,
} from './starPhysics';

describe('star physics', () => {
  it('reads temperatures from spectral types', () => {
    expect(temperatureFromSpectralType('G2V')).toBeCloseTo(5_800, -2);
    expect(temperatureFromSpectralType('M1-M2Ia-Iab')).toBeLessThan(3_800);
    expect(temperatureFromSpectralType('A1V')).toBeGreaterThan(9_000);
    expect(temperatureFromSpectralType('')).toBeNull();
    // Linear catalogue colours: the Sun's blue/red ratio is ≈ 0.8.
    expect(temperatureFromColor(1, 0.9, 0.796)).toBeCloseTo(5_778, -1);
    expect(temperatureFromColor(1, 0.6, 0.3)).toBeLessThan(4_000);
    expect(temperatureFromColor(0.6, 0.8, 1)).toBeGreaterThan(9_000);
  });

  it('gives the Sun one solar radius and sensible giants and dwarfs', () => {
    expect(bolometricCorrection(5_772)).toBeCloseTo(-0.07, 1);
    expect(stellarRadius(4.83, 5_772) / SUN_RADIUS_M).toBeCloseTo(1, 1);
    // Betelgeuse: M_V ≈ −5.85, T ≈ 3,600 K → several hundred solar radii.
    const betel = stellarRadius(-5.85, 3_600) / SUN_RADIUS_M;
    expect(betel).toBeGreaterThan(400);
    expect(betel).toBeLessThan(1_500);
    // Sirius A: M_V ≈ 1.42, T ≈ 9,940 K → ≈ 1.7 R☉.
    const sirius = stellarRadius(1.42, 9_940) / SUN_RADIUS_M;
    expect(sirius).toBeGreaterThan(1.4);
    expect(sirius).toBeLessThan(2.1);
  });

  it('colours stars by temperature', () => {
    const red = blackbodyRgb(3_500);
    const blue = blackbodyRgb(20_000);
    expect(red[0]).toBe(1);
    expect(red[2]).toBeLessThan(0.5);
    expect(blue[2]).toBe(1);
    expect(blue[0]).toBeLessThan(0.9);
  });
});
