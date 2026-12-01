/**
 * Google-Earth-style camera state near a body:
 *
 *   { target point (body-fixed), distance, heading, tilt }
 *
 * and the camera pose derived from it. The camera always looks at the
 * target; heading is the compass direction of the view at the target
 * (clockwise from north), tilt the angle between the view and straight down
 * there. The camera's right axis is built horizontal at the target, so the
 * horizon is level by construction (no roll, ever).
 *
 * Positions are body-fixed metres from the body's centre (Earth: ECEF), so the
 * view turns with the body. Everything is float64.
 */
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import type { UniverseCamera } from '../engine/camera';
import type { BodyState, Universe } from '../engine/Universe';
import { ecefToGeodetic, geodeticToEcef, geodeticUp, intersectRayEllipsoid } from '../engine/frames';

const DEG = Math.PI / 180;
const _m = new Matrix3();
const _m4 = new Matrix4();
const _c = new Vector3();
const _o = new Vector3();
const _d = new Vector3();

export interface GlobeState {
  body: BodyState;
  /** Target, body-fixed metres from the body centre. */
  target: Vector3;
  /** Camera distance from the target (m). */
  distance: number;
  /** View direction at the target, radians clockwise from north. */
  heading: number;
  /** Radians from straight down (0) toward the horizon (π/2). */
  tilt: number;
}

export interface Geo {
  /** Radians. */
  lat: number;
  lon: number;
  /** Height above the body's surface (m). */
  h: number;
}

/** Body-fixed point → latitude / longitude (rad) / height. Earth: WGS84 geodetic; others: spherical. */
export function toGeo(body: BodyState, p: Vector3, out: Geo = { lat: 0, lon: 0, h: 0 }): Geo {
  if (body.id === 'earth') {
    const g = ecefToGeodetic(p);
    out.lat = g.lat * DEG;
    out.lon = g.lon * DEG;
    out.h = g.height;
    return out;
  }
  const r = p.length();
  out.lat = Math.asin(Math.max(-1, Math.min(1, p.z / Math.max(r, 1e-9))));
  out.lon = Math.atan2(p.y, p.x);
  out.h = r - body.radius;
  return out;
}

export function fromGeo(body: BodyState, g: Geo, out = new Vector3()): Vector3 {
  if (body.id === 'earth') return geodeticToEcef(g.lat / DEG, g.lon / DEG, g.h, out);
  const r = body.radius + g.h;
  return out.set(
    r * Math.cos(g.lat) * Math.cos(g.lon),
    r * Math.cos(g.lat) * Math.sin(g.lon),
    r * Math.sin(g.lat),
  );
}

/** Local frame at a body-fixed point: up (surface normal), east, north. */
export function localFrame(
  body: BodyState,
  p: Vector3,
  up = new Vector3(),
  east = new Vector3(),
  north = new Vector3(),
): { up: Vector3; east: Vector3; north: Vector3 } {
  if (body.id === 'earth') geodeticUp(p, up);
  else up.copy(p).normalize();
  east.set(-up.y, up.x, 0); // Z × up
  if (east.lengthSq() < 1e-12) east.set(0, 1, 0);
  east.normalize();
  north.crossVectors(up, east).normalize();
  return { up, east, north };
}

const _up = new Vector3();
const _east = new Vector3();
const _north = new Vector3();
const _h = new Vector3();
const _f = new Vector3();
const _right = new Vector3();
const _camUp = new Vector3();

/**
 * Camera position and orientation (body-fixed) for a state. Returns the
 * body-fixed camera position, forward, right and up vectors.
 */
export function poseLocal(s: GlobeState): { pos: Vector3; forward: Vector3; right: Vector3; up: Vector3 } {
  localFrame(s.body, s.target, _up, _east, _north);
  _h.copy(_north).multiplyScalar(Math.cos(s.heading)).addScaledVector(_east, Math.sin(s.heading));
  // From the target toward the camera.
  _c.copy(_up).multiplyScalar(Math.cos(s.tilt)).addScaledVector(_h, -Math.sin(s.tilt));
  const pos = new Vector3().copy(s.target).addScaledVector(_c, s.distance);
  _f.copy(_c).negate();
  _right.crossVectors(_h, _up).normalize(); // horizontal at the target: no roll
  _camUp.crossVectors(_right, _f).normalize();
  return { pos, forward: _f.clone(), right: _right.clone(), up: _camUp.clone() };
}

/** Writes the state's pose into the camera (anchor frame). */
export function writePose(s: GlobeState, cam: UniverseCamera, universe: Universe): void {
  const p = poseLocal(s);
  const centre = cam.bodyInAnchor(universe, s.body, _o);
  const rot = cam.bodyRotationInAnchor(universe, s.body, _m);
  cam.position.copy(p.pos).applyMatrix3(rot).add(centre);
  const r = p.right.applyMatrix3(rot);
  const u = p.up.applyMatrix3(rot);
  const back = p.forward.applyMatrix3(rot).negate();
  _m4.makeBasis(r, u, back);
  cam.quaternion.setFromRotationMatrix(_m4).normalize();
}

/** Camera position and forward direction in body-fixed coordinates. */
export function cameraLocal(
  body: BodyState,
  cam: UniverseCamera,
  universe: Universe,
): { pos: Vector3; forward: Vector3; up: Vector3 } {
  const centre = cam.bodyInAnchor(universe, body, _o);
  const toLocal = cam.bodyRotationInAnchor(universe, body, _m).transpose();
  const pos = cam.position.clone().sub(centre).applyMatrix3(toLocal);
  const forward = cam.forward(new Vector3()).applyMatrix3(toLocal);
  const up = cam.up(new Vector3()).applyMatrix3(toLocal);
  return { pos, forward, up };
}

/**
 * State for the camera as it is now, looking at `target` (body-fixed), which
 * must lie on (or very near) the view's centre line. Roll is dropped.
 */
export function stateFromCamera(
  body: BodyState,
  target: Vector3,
  camPos: Vector3,
  camUp: Vector3,
): GlobeState {
  const { up, east, north } = localFrame(body, target, new Vector3(), new Vector3(), new Vector3());
  const toCam = camPos.clone().sub(target);
  const distance = Math.max(toCam.length(), 1e-3);
  const c = toCam.divideScalar(distance);
  const cosT = Math.max(-1, Math.min(1, c.dot(up)));
  const tilt = Math.acos(cosT);
  const sinT = Math.sin(tilt);
  const h = new Vector3();
  if (sinT > 1e-6) h.copy(up).multiplyScalar(cosT).sub(c).divideScalar(sinT);
  else h.copy(camUp).addScaledVector(up, -camUp.dot(up)); // straight down: screen-up is the heading
  if (h.lengthSq() < 1e-18) h.copy(north);
  h.normalize();
  const heading = Math.atan2(h.dot(east), h.dot(north));
  return { body, target: target.clone(), distance, heading, tilt };
}

/**
 * Where a body-fixed ray hits the body's surface raised by `height`
 * (Earth: the ellipsoid), or null.
 */
export function hitSurface(body: BodyState, origin: Vector3, dir: Vector3, height: number): Vector3 | null {
  const t = intersectRayEllipsoid(origin, dir, body.radius + height, body.polarRadius + height);
  if (t < 0) return null;
  return origin.clone().addScaledVector(dir, t);
}

/**
 * The offset `h` such that the body-fixed point lies exactly on the body's
 * ellipsoid raised by `h` (semi-axes a + h, b + h) — the surface
 * {@link hitSurface} intersects.
 */
export function raisedHeight(body: BodyState, p: Vector3): number {
  const a = body.radius;
  const b = body.polarRadius;
  const rho2 = p.x * p.x + p.y * p.y;
  const z2 = p.z * p.z;
  let h = p.length() - (a + b) / 2;
  for (let i = 0; i < 30; i++) {
    const A = a + h;
    const B = b + h;
    const f = rho2 / (A * A) + z2 / (B * B) - 1;
    const df = (-2 * rho2) / (A * A * A) - (2 * z2) / (B * B * B);
    const step = f / df;
    h -= step;
    if (Math.abs(step) < 1e-9) break;
  }
  return h;
}

/** Closest point of a (unit) body-fixed ray to the body centre, or null if it is behind the origin. */
export function closestToCentre(origin: Vector3, dir: Vector3): Vector3 | null {
  const t = -origin.dot(dir);
  if (t <= 0) return null;
  return _d.copy(origin).addScaledVector(dir, t).clone();
}

/** Wraps a longitude difference into [−π, π]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

export const _quatTmp = new Quaternion();
