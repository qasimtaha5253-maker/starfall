import { RELATIVITY_VERT_PARS } from '../../engine/relativity';

/**
 * GLSL snippets shared by custom materials. Every custom material in Starfall
 * includes the logarithmic-depth chunks because the renderer runs with
 * `logarithmicDepthBuffer: true`. The vertex chunk goes right after
 * `gl_Position` is set and also applies relativistic aberration.
 */

export const LOGDEPTH_VERT_PARS = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${RELATIVITY_VERT_PARS}
`;
export const LOGDEPTH_VERT = /* glsl */ `
gl_Position = relAberrate(gl_Position);
#include <logdepthbuf_vertex>
`;
export const LOGDEPTH_FRAG_PARS = /* glsl */ `
#include <logdepthbuf_pars_fragment>
`;
export const LOGDEPTH_FRAG = /* glsl */ `
#include <logdepthbuf_fragment>
`;

/**
 * Point-sprite brightness model (keep in sync with `pointSpriteForMagnitude`).
 * Outputs size (px, before pixel ratio), alpha and HDR intensity.
 */
export const POINT_SPRITE_GLSL = /* glsl */ `
vec3 pointSpriteForMagnitude(float mag, float limitMag, float minSize) {
  float flux = pow(10.0, -0.4 * (mag - limitMag));
  if (flux < 1.0) return vec3(minSize, pow(flux, 1.35), 1.0);
  float size = minSize * min(pow(flux, 0.22), 14.0);
  float intensity = min(1.0 + log(flux) / log(10.0) * 0.9, 10.0);
  return vec3(size, 1.0, intensity);
}
`;

/** Soft round sprite with a bright core and a faint halo. */
export const SPRITE_SHAPE_GLSL = /* glsl */ `
float spriteFalloff(vec2 pc) {
  vec2 d = pc * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) return 0.0;
  float core = exp(-r2 * 9.0);
  float halo = exp(-r2 * 3.0) * 0.25 * (1.0 - r2);
  return core + halo;
}
`;
