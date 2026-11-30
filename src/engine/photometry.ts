/**
 * Photometry helpers shared by every point-like object (stars, planets seen
 * from afar, galaxies) so brightness is consistent across layers.
 */
import { METERS_PER_AU, METERS_PER_PC } from './units';

/** Apparent magnitude of the Sun at 1 AU. */
export const SUN_APPARENT_MAG_1AU = -26.74;
/** Absolute (V) magnitude of the Sun. */
export const SUN_ABSOLUTE_MAG = 4.83;

/** Apparent magnitude from absolute magnitude and distance in metres. */
export function apparentMagnitude(absMag: number, distanceMeters: number): number {
  const pc = Math.max(distanceMeters / METERS_PER_PC, 1e-12);
  return absMag + 5 * Math.log10(pc) - 5;
}

/** Lambert-sphere phase function Φ(α), α = Sun–body–observer angle (radians). */
export function lambertPhase(alpha: number): number {
  return (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
}

/**
 * Apparent magnitude of a body shining by reflected sunlight.
 * @param radius body radius (m)
 * @param albedo geometric albedo
 * @param dSun body–Sun distance (m)
 * @param dObs body–observer distance (m)
 * @param phaseAngle Sun–body–observer angle (rad)
 */
export function reflectedMagnitude(
  radius: number,
  albedo: number,
  dSun: number,
  dObs: number,
  phaseAngle: number,
): number {
  const phase = Math.max(lambertPhase(phaseAngle), 1e-6);
  const ratio = albedo * (radius / dObs) ** 2 * phase * (METERS_PER_AU / dSun) ** 2;
  return SUN_APPARENT_MAG_1AU - 2.5 * Math.log10(Math.max(ratio, 1e-300));
}

/**
 * Point-sprite appearance for an apparent magnitude.
 *  - fainter than `limitMag`: minimum size, alpha drops with flux
 *  - brighter: alpha 1, size grows slowly with flux, HDR intensity for bloom
 * Mirrors the GLSL in `src/layers/shared/pointSprite.ts`.
 */
export function pointSpriteForMagnitude(
  mag: number,
  limitMag = 6.5,
  minSizePx = 2.2,
): { size: number; alpha: number; intensity: number } {
  const flux = 10 ** (-0.4 * (mag - limitMag));
  if (flux < 1) return { size: minSizePx, alpha: Math.pow(flux, 1.35), intensity: 1 };
  const size = minSizePx * Math.min(Math.pow(flux, 0.22), 14);
  const intensity = Math.min(1 + Math.log10(flux) * 0.9, 10);
  return { size, alpha: 1, intensity };
}

/** B−V colour index → linear RGB (approximation of blackbody colours, Ballesteros 2012 + Tanner Helland). */
export function bvToRgb(bv: number): [number, number, number] {
  const b = Math.min(Math.max(bv, -0.4), 2.0);
  // temperature (Ballesteros' formula)
  const t = 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
  return kelvinToRgb(t);
}

/** Colour temperature (K) → normalised sRGB-ish RGB in 0..1 (Tanner Helland fit). */
export function kelvinToRgb(kelvin: number): [number, number, number] {
  const t = kelvin / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const c = (x: number) => Math.min(Math.max(x, 0), 255) / 255;
  return [c(r), c(g), c(b)];
}
