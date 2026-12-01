import { Matrix3, Vector3 } from 'three';
import type { UniverseCamera } from '../engine/camera';
import type { BodyState, Universe } from '../engine/Universe';
import { ecefToGeodetic, geodeticUp, intersectRayEllipsoid } from '../engine/frames';

export interface SurfaceHit {
  body: BodyState;
  /** Hit point, anchor frame (metres). */
  point: Vector3;
  /** Distance along the ray, metres. */
  distance: number;
}

/** Optional extra ray-caster (e.g. Google 3D Tiles) working in the anchor frame. */
export type ExtraPicker = (origin: Vector3, dir: Vector3) => SurfaceHit | null;

export interface NearestBody {
  body: BodyState;
  /** Distance from camera to the body's surface (≥ 0), metres. */
  altitude: number;
  /** Body centre in anchor frame. */
  centre: Vector3;
}

/**
 * A distant object (star, galaxy, nebula…) that navigation should treat as the
 * centre of attention: zoom toward it and stop at a sensible distance, orbit
 * around it, zoom out away from it.
 */
export interface DeepFocus {
  id: string;
  /** Heliocentric ecliptic position (m). */
  position: (out: Vector3) => Vector3;
  /** Physical radius (m). */
  radius: number;
  /** Closest approach to the centre (m). */
  minDist: number;
}

const _o = new Vector3();
const _d = new Vector3();
const _c = new Vector3();
const _m = new Matrix3();
const _mt = new Matrix3();

/**
 * Geometric queries the navigation controllers need, all expressed in the
 * camera's anchor frame (float64 metres) so they stay precise at street level.
 */
export class NavWorld {
  /** Viewport in CSS pixels. */
  width = 1;
  height = 1;
  readonly extraPickers: ExtraPicker[] = [];
  /** Terrain height above the ellipsoid under the camera if known (from 3D tiles), metres. */
  terrainHeight: number | null = null;
  /** The selected / close-up deep-sky object, if any (set by the engine). */
  deepFocusProvider: (() => DeepFocus | null) | null = null;

  constructor(
    readonly universe: Universe,
    readonly camera: UniverseCamera,
  ) {}

  /** Ray direction (anchor axes, unit) through a CSS-pixel position. */
  rayFromScreen(x: number, y: number, out = new Vector3()): Vector3 {
    const ndcX = (x / this.width) * 2 - 1;
    const ndcY = 1 - (y / this.height) * 2;
    const t = Math.tan(((this.camera.fovY / 2) * Math.PI) / 180);
    out.set(ndcX * t * (this.width / this.height), ndcY * t, -1).normalize();
    return out.applyQuaternion(this.camera.quaternion);
  }

  /** Projects an anchor-frame point to CSS pixels; returns null if behind the camera. */
  projectToScreen(p: Vector3): { x: number; y: number } | null {
    const v = _o.copy(p).sub(this.camera.position).applyQuaternion(this.camera.quaternion.clone().invert());
    if (v.z >= 0) return null;
    const t = Math.tan(((this.camera.fovY / 2) * Math.PI) / 180);
    const ndcX = v.x / (-v.z * t * (this.width / this.height));
    const ndcY = v.y / (-v.z * t);
    return { x: ((ndcX + 1) / 2) * this.width, y: ((1 - ndcY) / 2) * this.height };
  }

  /** Nearest ray intersection with any body (ellipsoids) or extra pickers. */
  pick(origin: Vector3, dir: Vector3): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    for (const picker of this.extraPickers) {
      const h = picker(origin, dir);
      if (h && (!best || h.distance < best.distance)) best = h;
    }
    for (const body of this.universe.bodies) {
      this.camera.bodyInAnchor(this.universe, body, _c);
      this.camera.bodyRotationInAnchor(this.universe, body, _m);
      _mt.copy(_m).transpose();
      _o.copy(origin).sub(_c).applyMatrix3(_mt);
      _d.copy(dir).applyMatrix3(_mt);
      const t = intersectRayEllipsoid(_o, _d, body.radius, body.polarRadius);
      if (t >= 0 && (!best || t < best.distance)) {
        best = { body, point: origin.clone().addScaledVector(dir, t), distance: t };
      }
    }
    return best;
  }

  pickScreen(x: number, y: number): SurfaceHit | null {
    return this.pick(this.camera.position, this.rayFromScreen(x, y));
  }

  /** Altitude above a body's reference ellipsoid (Earth: WGS84 geodetic height). */
  altitudeAbove(body: BodyState, p: Vector3 = this.camera.position): number {
    this.camera.bodyInAnchor(this.universe, body, _c);
    this.camera.bodyRotationInAnchor(this.universe, body, _m);
    _o.copy(p).sub(_c).applyMatrix3(_mt.copy(_m).transpose());
    if (body.id === 'earth') return ecefToGeodetic(_o).height;
    // Spheroid approximation for other bodies
    const r = _o.length();
    const sinLat = r > 0 ? _o.z / r : 0;
    const rs =
      1 / Math.sqrt((1 - sinLat * sinLat) / body.radius ** 2 + (sinLat * sinLat) / body.polarRadius ** 2);
    return r - rs;
  }

  /**
   * The deep-sky focus if it dominates the view: closer to the camera than any
   * Solar-System surface. Returns its anchor-frame centre and distance.
   */
  deepFocus(): { focus: DeepFocus; centre: Vector3; distance: number } | null {
    const f = this.deepFocusProvider?.();
    if (!f) return null;
    const centre = this.camera.helioToAnchor(f.position(_c), new Vector3());
    const distance = centre.distanceTo(this.camera.position);
    if (!(distance < this.nearestBody().altitude)) return null;
    return { focus: f, centre, distance };
  }

  /** The body whose surface is closest to the camera. */
  nearestBody(): NearestBody {
    let best: NearestBody | null = null;
    for (const body of this.universe.bodies) {
      const alt = this.altitudeAbove(body);
      if (!best || alt < best.altitude) {
        best = { body, altitude: alt, centre: this.camera.bodyInAnchor(this.universe, body, new Vector3()) };
      }
    }
    return best!;
  }

  /**
   * The dominant body: the most local anchor zone containing the camera
   * (Moon → Earth → Sun …). Used as the zoom-out centre and HUD reference.
   */
  focusBody(): NearestBody {
    const anchor = this.camera.chooseAnchor(this.universe);
    const body = this.universe.get(anchor.body);
    return {
      body,
      altitude: Math.max(this.altitudeAbove(body), 0),
      centre: this.camera.bodyInAnchor(this.universe, body, new Vector3()),
    };
  }

  /**
   * Zoom "magnetism": the body nearest the pointer ray within `tolPx` CSS
   * pixels of its disc. Lets a zoom aimed at a dot converge on it exactly.
   */
  snapTarget(
    dir: Vector3,
    tolPx = 28,
    prefer: BodyState | null = null,
  ): { body: BodyState; dir: Vector3 } | null {
    const ppr = this.height / 2 / Math.tan(((this.camera.fovY / 2) * Math.PI) / 180);
    const tol = tolPx / ppr;
    let best: { body: BodyState; dir: Vector3; score: number } | null = null;
    for (const body of this.universe.bodies) {
      const v = this.camera.bodyInAnchor(this.universe, body, new Vector3()).sub(this.camera.position);
      const d = v.length();
      if (d <= body.radius) continue;
      v.divideScalar(d);
      const ang = Math.acos(Math.max(-1, Math.min(1, v.dot(dir))));
      const angR = Math.asin(body.radius / d);
      let score = ang - angR;
      if (prefer && body.id === prefer.id && score < tol) score = -Infinity;
      if (score < tol && (!best || score < best.score)) best = { body, dir: v, score };
    }
    return best ? { body: best.body, dir: best.dir } : null;
  }

  /** Local "up" (surface normal direction) at an anchor-frame point above a body. */
  upAt(body: BodyState, p: Vector3, out = new Vector3()): Vector3 {
    this.camera.bodyInAnchor(this.universe, body, _c);
    this.camera.bodyRotationInAnchor(this.universe, body, _m);
    _o.copy(p).sub(_c).applyMatrix3(_mt.copy(_m).transpose());
    if (body.id === 'earth') geodeticUp(_o, out);
    else out.copy(_o).normalize();
    return out.applyMatrix3(_m);
  }

  /** Body's rotation axis (north) in anchor axes. */
  northAxis(body: BodyState, out = new Vector3()): Vector3 {
    this.camera.bodyRotationInAnchor(this.universe, body, _m);
    return out.set(0, 0, 1).applyMatrix3(_m);
  }

  /**
   * Distance scale used for speed: distance to the nearest surface, never
   * less than a small epsilon.
   */
  scaleDistance(): number {
    return Math.max(this.nearestBody().altitude, 0.5);
  }
}
