/**
 * How bright points look in a photograph: a soft glow and the four-pointed
 * diffraction spikes of a telescope, both growing with brightness. Shared by
 * the star field and the planet / Sun points.
 */

/** Apparent magnitude at which glare starts. */
export const GLARE_FROM_MAG = 2;
/** Glare radius gained per magnitude, CSS px. */
const PX_PER_MAG = 11;

/** Glare radius in CSS px for an apparent magnitude; `max` is the quality tier's cap (0 = off). */
export function glareRadius(mag: number, max: number): number {
  return Math.min(Math.max(0, GLARE_FROM_MAG - mag) * PX_PER_MAG, max);
}

/** Vertex shader: mirrors `glareRadius`, and shrinks the glare before its centre leaves the screen. */
export const GLARE_VERT_GLSL = /* glsl */ `
float glareRadius(float mag, float maxR) {
  return min(max(0.0, ${GLARE_FROM_MAG.toFixed(1)} - mag) * ${PX_PER_MAG.toFixed(1)}, maxR);
}
// Points vanish when their centre leaves the screen; ease the glare out first.
float glareEdge(vec4 clip, float radius, vec2 halfSize) {
  vec2 room = (1.0 - abs(clip.xy / max(clip.w, 1e-12))) * halfSize;
  return clamp(min(room.x, room.y) / max(radius * 0.35, 1.0), 0.0, 1.0);
}
`;

/** Fragment shader: glow and spikes at `p` (CSS px from the centre), beyond a core of radius `core`. */
export const GLARE_FRAG_GLSL = /* glsl */ `
float glareShape(vec2 p, float core, float radius) {
  float edge = 1.0 - length(p) / radius;
  if (edge <= 0.0) return 0.0;
  float q = length(p) / core;
  float glow = 0.12 * edge * edge * edge / (1.0 + 1.5 * q * q);
  vec2 a = abs(p);
  float w = 0.7 + 0.04 * core;
  vec2 across = exp(-(a.yx * a.yx) / (w * w));
  vec2 along = max(1.0 - a / radius, 0.0);
  float spikes = dot(across, along * along * along) * 0.32;
  // Small glares are gentle, so stars don't switch on as they brighten.
  return (glow + spikes) * smoothstep(0.0, 26.0, radius);
}
`;
