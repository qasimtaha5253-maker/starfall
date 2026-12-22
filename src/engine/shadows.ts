/**
 * Shadows between Solar-System bodies: how much of the Sun's disc a body hides
 * as seen from a point (penumbra, umbra and antumbra all follow from the two
 * angular radii and their separation). The GLSL below is the same maths as the
 * TypeScript, which is what the tests check.
 */
import { Vector3 } from 'three';
import type { BodyId } from '../data/bodies';
import type { BodyState, Universe } from './Universe';

/** Most casters a body can have at once (Jupiter's four Galilean moons). */
export const MAX_SHADOW_CASTERS = 4;

/**
 * Radius a body casts its shadow with, km, where it differs from the drawn one.
 * Earth's lower atmosphere is opaque to grazing sunlight and widens the umbra
 * (Danjon's enlargement; same value as astronomy-engine's eclipse search).
 */
const SHADOW_RADIUS_KM: Partial<Record<BodyId, number>> = { earth: 6371 + 88, moon: 1737.4 };

export function shadowRadiusKm(b: BodyState): number {
  return SHADOW_RADIUS_KM[b.id] ?? (b.def.radiusKm + b.def.polarRadiusKm) / 2;
}

/** Area of a circular segment of radius r and half-angle t; the series avoids cancellation at small angles. */
function segment(r: number, t: number): number {
  return r * r * (t < 0.1 ? ((2 * t * t * t) / 3) * (1 - 0.2 * t * t) : t - Math.sin(t) * Math.cos(t));
}

/** Fraction of a disc of angular radius `a` hidden by one of radius `b` whose centre is `s` away (same units). */
export function discCovered(a: number, b: number, s: number): number {
  if (s >= a + b) return 0;
  if (s <= Math.abs(a - b)) return b >= a ? 1 : (b * b) / (a * a);
  const x = (a * a + (s - b) * (s + b)) / (2 * s);
  const h = Math.sqrt(Math.max(a * a - x * x, 0));
  return Math.min(1, (segment(a, Math.atan2(h, x)) + segment(b, Math.atan2(h, s - x))) / (Math.PI * a * a));
}

const _s = new Vector3();
const _m = new Vector3();

/** Fraction of the Sun's disc visible from `p` past one caster (all in the same frame and unit). */
export function sunVisibleFrom(
  p: Vector3,
  sun: Vector3,
  sunRadius: number,
  caster: Vector3,
  casterRadius: number,
): number {
  _s.copy(sun).sub(p);
  _m.copy(caster).sub(p);
  const ds = _s.length();
  const dm = _m.length();
  _s.divideScalar(ds);
  _m.divideScalar(dm);
  if (dm >= ds || _s.dot(_m) <= 0) return 1;
  const sep = Math.asin(Math.min(1, _s.cross(_m).length()));
  return 1 - discCovered(Math.asin(sunRadius / ds), Math.asin(Math.min(1, casterRadius / dm)), sep);
}

/** What shades a body right now: body-fixed axes, km, casters as (x, y, z, radius). */
export interface BodyShadows {
  count: number;
  readonly casters: { x: number; y: number; z: number; w: number }[];
  /** The Sun as (x, y, z, radius). */
  readonly sun: { x: number; y: number; z: number; w: number };
}

export function createBodyShadows(): BodyShadows {
  return {
    count: 0,
    casters: Array.from({ length: MAX_SHADOW_CASTERS }, () => ({ x: 0, y: 0, z: 0, w: 0 })),
    sun: { x: 1, y: 0, z: 0, w: 0 },
  };
}

const _axis = new Vector3();
const _rel = new Vector3();

/**
 * Finds the bodies of the same planetary system whose shadow (penumbra
 * included) comes within `reachKm` of `body`'s centre.
 */
export function findShadows(
  u: Universe,
  body: BodyState,
  out: BodyShadows,
  reachKm = body.def.radiusKm,
): BodyShadows {
  out.count = 0;
  if (body.id === 'sun') return out;
  const sunR = u.get('sun').def.radiusKm;
  const system = body.def.parent && body.def.parent !== 'sun' ? body.def.parent : body.id;
  for (const c of u.bodies) {
    if (c === body || c.id === 'sun') continue;
    if (c.id !== system && c.def.parent !== system) continue;
    _rel.copy(body.position).sub(c.position).multiplyScalar(1e-3);
    const dSun = c.position.length() * 1e-3;
    _axis.copy(c.position).multiplyScalar(1e-3 / dSun); // Sun → caster
    const along = _rel.dot(_axis);
    if (along <= 0) continue;
    const across = Math.sqrt(Math.max(_rel.lengthSq() - along * along, 0));
    const r = shadowRadiusKm(c);
    const penumbra = r + ((sunR + r) * (along + reachKm)) / dSun;
    if (across > reachKm + penumbra) continue;
    _rel.negate().applyMatrix3(body.inverseRotation);
    const slot = out.casters[out.count++];
    slot.x = _rel.x;
    slot.y = _rel.y;
    slot.z = _rel.z;
    slot.w = r;
    if (out.count === MAX_SHADOW_CASTERS) break;
  }
  _rel.copy(body.position).multiplyScalar(-1e-3).applyMatrix3(body.inverseRotation);
  out.sun.x = _rel.x;
  out.sun.y = _rel.y;
  out.sun.z = _rel.z;
  out.sun.w = sunR;
  return out;
}

const _sun = new Vector3();
const _caster = new Vector3();

/** Fraction of the Sun visible from a body-fixed point (km) past all of a body's casters. */
export function sunlightAt(sh: BodyShadows, p: Vector3): number {
  let f = 1;
  _sun.set(sh.sun.x, sh.sun.y, sh.sun.z);
  for (let i = 0; i < sh.count; i++) {
    const c = sh.casters[i];
    f *= sunVisibleFrom(p, _sun, sh.sun.w, _caster.set(c.x, c.y, c.z), c.w);
  }
  return f;
}

/** Uniforms for {@link SHADOW_GLSL}; fill with {@link setShadowUniforms}. No shadows until then. */
export function shadowUniforms() {
  return {
    uShadowCount: { value: 0 },
    uShadowCasters: { value: new Float32Array(MAX_SHADOW_CASTERS * 4) },
    uShadowSun: { value: new Float32Array([1, 0, 0, 0]) },
  };
}
export type ShadowUniforms = ReturnType<typeof shadowUniforms>;

export function setShadowUniforms(u: ShadowUniforms, sh: BodyShadows): void {
  u.uShadowCount.value = sh.count;
  if (sh.count === 0) return;
  sh.casters.forEach((c, i) => u.uShadowCasters.value.set([c.x, c.y, c.z, c.w], i * 4));
  u.uShadowSun.value.set([sh.sun.x, sh.sun.y, sh.sun.z, sh.sun.w]);
}

export const SHADOW_GLSL = /* glsl */ `
uniform int uShadowCount;
uniform vec4 uShadowCasters[${MAX_SHADOW_CASTERS}];
uniform vec4 uShadowSun;

float shSegment(float r, float t) {
  return r * r * (t < 0.1 ? 2.0 * t * t * t / 3.0 * (1.0 - 0.2 * t * t) : t - sin(t) * cos(t));
}
// Fraction of a disc of radius a hidden by one of radius b at separation s.
float discCovered(float a, float b, float s) {
  if (s >= a + b) return 0.0;
  if (s <= abs(a - b)) return b >= a ? 1.0 : (b * b) / (a * a);
  float x = (a * a + (s - b) * (s + b)) / (2.0 * s);
  float h = sqrt(max(a * a - x * x, 0.0));
  return min(1.0, (shSegment(a, atan(h, x)) + shSegment(b, atan(h, s - x))) / (3.14159265 * a * a));
}
// Angular radii (Sun, caster) and separation seen from a body-fixed point, km; separation < 0: not in front.
vec3 shadowAngles(vec3 p, vec4 caster) {
  vec3 s = uShadowSun.xyz - p;
  vec3 m = caster.xyz - p;
  float ds = length(s);
  float dm = length(m);
  s /= ds;
  m /= dm;
  if (dot(s, m) <= 0.0) return vec3(0.0, 0.0, -1.0);
  return vec3(asin(uShadowSun.w / ds), asin(min(1.0, caster.w / dm)), asin(min(1.0, length(cross(s, m)))));
}
// Fraction of the Sun's disc visible from a body-fixed point (km).
float sunVisible(vec3 p) {
  float f = 1.0;
  for (int i = 0; i < ${MAX_SHADOW_CASTERS}; i++) {
    if (i >= uShadowCount) break;
    vec3 a = shadowAngles(p, uShadowCasters[i]);
    if (a.z >= 0.0) f *= 1.0 - discCovered(a.x, a.y, a.z);
  }
  return f;
}
`;
