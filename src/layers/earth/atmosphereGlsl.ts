import { SHADOW_GLSL } from '../../engine/shadows';

/**
 * Single-scattering Rayleigh + Mie atmosphere (Nishita-style ray march),
 * evaluated in "planet space": kilometres, origin at Earth's centre, body-fixed
 * axes with z scaled by a/b so the WGS84 ellipsoid becomes a sphere of radius
 * `uPlanetRadius`.
 */
export const ATMOSPHERE_RADIUS_KM = 100;

/** Rayleigh scattering coefficients at sea level, 1/km (680, 550, 440 nm). */
export const RAYLEIGH_BETA = [5.8e-3, 13.5e-3, 33.1e-3] as const;
export const MIE_BETA = 4e-3;

export const ATMOSPHERE_GLSL = /* glsl */ `
${SHADOW_GLSL}
uniform float uPlanetRadius;
// a/b: planet space → body-fixed km divides z by this.
uniform float uPlanetZScale;
uniform float uAtmosRadius;
uniform vec3 uSunDirPlanet;
uniform float uSunIntensity;

const vec3 BETA_R = vec3(5.8e-3, 13.5e-3, 33.1e-3);
const float BETA_M = 4e-3;
const float H_R = 8.0;
const float H_M = 1.2;
const float MIE_G = 0.76;

// Returns (near, far) distances along the ray; near > far means no hit.
vec2 raySphere(vec3 o, vec3 d, float r) {
  float b = dot(o, d);
  float c = dot(o, o) - r * r;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(1e9, -1e9);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

float phaseRayleigh(float mu) { return 3.0 / (16.0 * 3.14159265) * (1.0 + mu * mu); }
float phaseMie(float mu) {
  float g2 = MIE_G * MIE_G;
  return 3.0 / (8.0 * 3.14159265) * ((1.0 - g2) * (1.0 + mu * mu)) /
         ((2.0 + g2) * pow(1.0 + g2 - 2.0 * MIE_G * mu, 1.5));
}

// Optical depth (Rayleigh, Mie) from p toward the sun to the top of the atmosphere.
vec2 sunOpticalDepth(vec3 p, int steps) {
  vec2 t = raySphere(p, uSunDirPlanet, uAtmosRadius);
  float len = max(t.y, 0.0);
  float ds = len / float(steps);
  vec2 od = vec2(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= steps) break;
    vec3 q = p + uSunDirPlanet * (ds * (float(i) + 0.5));
    float h = length(q) - uPlanetRadius;
    if (h < 0.0) return vec2(1e6);
    od += vec2(exp(-h / H_R), exp(-h / H_M)) * ds;
  }
  return od;
}

// In-scattered light and mono transmittance along [tStart, tEnd] of ray (o, d).
vec4 scatter(vec3 o, vec3 d, float tStart, float tEnd, int steps, int lightSteps) {
  float ds = (tEnd - tStart) / float(steps);
  vec3 sumR = vec3(0.0);
  vec3 sumM = vec3(0.0);
  vec2 odView = vec2(0.0);
  for (int i = 0; i < 24; i++) {
    if (i >= steps) break;
    vec3 p = o + d * (tStart + ds * (float(i) + 0.5));
    float h = max(length(p) - uPlanetRadius, 0.0);
    vec2 dens = vec2(exp(-h / H_R), exp(-h / H_M)) * ds;
    odView += dens;
    vec2 odSun = sunOpticalDepth(p, lightSteps);
    vec3 tau = BETA_R * (odView.x + odSun.x) + BETA_M * 1.1 * (odView.y + odSun.y);
    vec3 att = exp(-tau);
    // Air in the Moon's shadow scatters less: twilight all around the horizon in totality.
    if (uShadowCount > 0) att *= sunVisible(p / vec3(1.0, 1.0, uPlanetZScale));
    sumR += dens.x * att;
    sumM += dens.y * att;
  }
  float mu = dot(d, uSunDirPlanet);
  vec3 color = uSunIntensity * (sumR * BETA_R * phaseRayleigh(mu) + sumM * BETA_M * phaseMie(mu));
  vec3 trans = exp(-(BETA_R * odView.x + BETA_M * 1.1 * odView.y));
  return vec4(color, dot(trans, vec3(0.3333)));
}

// Sunlight colour arriving at a point (for reddened terminator lighting).
vec3 sunTransmittance(vec3 p) {
  vec2 od = sunOpticalDepth(p, 6);
  return exp(-(BETA_R * od.x + BETA_M * 1.1 * od.y));
}
`;
