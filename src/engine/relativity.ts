/**
 * What a fast traveller sees: aberration (the sky crowds toward the direction
 * of travel), the Doppler shift and relativistic beaming, from the standard
 * special-relativity formulas for the ship's velocity β = v/c.
 *
 * Aberration is applied to every vertex (a snippet inside the shared
 * log-depth chunk); colour and brightness depend only on where on the screen
 * a pixel is, so one full-screen pass applies them.
 */
import { Vector3 } from 'three';
import { SPEED_OF_LIGHT } from './units';

/** γβ follows the real speed up to here… */
const LINEAR = 0.6;
/** …then grows ever more slowly toward LINEAR + EXTRA (β ≈ 0.95). */
const EXTRA = 2.4;

/**
 * β used for the view at a free-flight speed (m/s). Free flight goes far
 * beyond c; the speed is read as distance covered per second of ship time, for
 * which any value is allowed (γβ = speed / c). At true values the whole sky
 * would shrink to a blinding dot, so past 0.6 c the growth is compressed.
 */
export function viewBeta(speed: number): number {
  const x = Math.max(0, speed) / SPEED_OF_LIGHT;
  let w = x;
  if (x > LINEAR) {
    const l = Math.log(x / LINEAR);
    w = LINEAR + (LINEAR * l) / (1 + (LINEAR * l) / EXTRA);
  }
  return w / Math.sqrt(1 + w * w);
}

export function gamma(beta: number): number {
  return 1 / Math.sqrt(1 - beta * beta);
}

/** Direction in which the traveller sees something that is really along `d` (unit). `boost` = β · direction of travel. */
export function aberrate(d: Vector3, boost: Vector3, out = new Vector3()): Vector3 {
  const beta = boost.length();
  if (beta < 1e-6) return out.copy(d);
  const g = gamma(beta);
  const along = d.dot(boost) / beta;
  const k = ((g - 1) * along + g * beta) / beta;
  return out
    .copy(d)
    .addScaledVector(boost, k)
    .divideScalar(g * (1 + beta * along));
}

/** Doppler factor (observed / emitted frequency) of light seen arriving from `dSeen`. */
export function dopplerSeen(dSeen: Vector3, boost: Vector3): number {
  return 1 / (gamma(boost.length()) * (1 - dSeen.dot(boost)));
}

/** hc/k in µm·K. */
const HC_K = 14_388;

/** Gain at wavelength λ (µm) when a blackbody at T kelvin is Doppler-shifted by D: it looks like one at D·T. */
export function planckGain(lambda: number, t: number, d: number): number {
  const x = HC_K / (lambda * t);
  return Math.expm1(x) / Math.expm1(x / d);
}

/** Velocity of the camera in units of c, in view axes; shared by every material (x, y, z). */
export const VIEW_BOOST = { value: new Vector3() };

/** Vertex shader declarations and code; no effect while uViewBoost is zero (its default). */
export const RELATIVITY_VERT_PARS = /* glsl */ `
uniform vec3 uViewBoost;
// Moves a clip-space position to where a moving observer sees it.
vec4 relAberrate(vec4 clip) {
  float b2 = dot(uViewBoost, uViewBoost);
  if (b2 < 1e-7) return clip;
  vec3 v = vec3(clip.x / projectionMatrix[0][0], clip.y / projectionMatrix[1][1], -clip.w);
  float r = length(v);
  if (r == 0.0) return clip;
  vec3 d = v / r;
  float b = sqrt(b2);
  float g = 1.0 / sqrt(1.0 - b2);
  float along = dot(d, uViewBoost) / b;
  v = r * (d + uViewBoost * (((g - 1.0) * along + g * b) / b)) / (g * (1.0 + b * along));
  return vec4(v.x * projectionMatrix[0][0], v.y * projectionMatrix[1][1],
              v.z * projectionMatrix[2][2] + projectionMatrix[3][2], -v.z);
}
`;

/** Brightness exponent: the eye (and the exposure) compresses the enormous real range. */
const COMPRESS = 0.38;

export const DOPPLER_GLSL = /* glsl */ `
float relPlanckGain(float lambda, float t, float d) {
  float x = ${HC_K.toFixed(1)} / (lambda * t);
  return (exp(min(x, 60.0)) - 1.0) / (exp(min(x / d, 60.0)) - 1.0);
}
// Screen gain of the colour pass at one wavelength (compressed, capped).
float relScreenGain(float lambda, float t, float d) {
  return min(pow(relPlanckGain(lambda, t, d), ${COMPRESS.toFixed(2)}), 14.0);
}
`;
