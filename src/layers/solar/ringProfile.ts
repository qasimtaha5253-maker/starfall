/**
 * Saturn's ring system as a radial opacity profile (radii in km, from the
 * NASA Saturnian Rings fact sheet): D, C, B rings, Cassini Division, A ring
 * with the Encke and Keeler gaps, and the narrow F ring.
 */
export const SATURN_RING_INNER_KM = 66_900;
export const SATURN_RING_OUTER_KM = 140_400;

export const SATURN_RING_GLSL = /* glsl */ `
float ringHash(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
float ringNoise(float x) {
  float i = floor(x); float f = fract(x);
  return mix(ringHash(i), ringHash(i + 1.0), f * f * (3.0 - 2.0 * f));
}
float saturnRingOpacity(float r) {
  float o = 0.0;
  // D ring
  o += 0.03 * step(66900.0, r) * step(r, 74510.0);
  // C ring with plateaus
  o += (0.12 + 0.08 * ringNoise(r / 300.0)) * step(74658.0, r) * step(r, 92000.0);
  // B ring: densest
  float b = smoothstep(92000.0, 94000.0, r) * (1.0 - smoothstep(117300.0, 117580.0, r));
  o += b * (0.72 + 0.25 * ringNoise(r / 180.0) + 0.1 * ringNoise(r / 37.0));
  // Cassini Division
  o += 0.05 * step(117580.0, r) * step(r, 122170.0);
  // A ring with Encke & Keeler gaps
  float a = smoothstep(122170.0, 122400.0, r) * (1.0 - smoothstep(136600.0, 136775.0, r));
  a *= 1.0 - step(133409.0, r) * step(r, 133745.0);
  a *= 1.0 - step(136505.0, r) * step(r, 136535.0);
  o += a * (0.5 + 0.15 * ringNoise(r / 120.0));
  // F ring
  o += 0.35 * smoothstep(140130.0, 140180.0, r) * (1.0 - smoothstep(140180.0, 140230.0, r));
  return clamp(o, 0.0, 0.97);
}
vec3 saturnRingColor(float r) {
  vec3 c = vec3(0.78, 0.70, 0.58);
  c = mix(c, vec3(0.88, 0.80, 0.66), smoothstep(92000.0, 100000.0, r) * (1.0 - smoothstep(117000.0, 118000.0, r)));
  c = mix(c, vec3(0.55, 0.50, 0.45), step(r, 92000.0));
  return c * (0.9 + 0.2 * ringNoise(r / 900.0));
}
`;
