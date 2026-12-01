import { Matrix3, Quaternion, Vector3 } from 'three';
import type { BodyState } from '../engine/Universe';
import { smoothstep } from '../engine/lod';
import { METERS_PER_GLY } from '../engine/units';
import type { DragButton, GestureHandler } from './InputManager';
import type { PinchUpdate } from './pinchGesture';
import type { DeepFocus, NavWorld } from './NavWorld';
import {
  cameraLocal,
  closestToCentre,
  fromGeo,
  hitSurface,
  localFrame,
  raisedHeight,
  stateFromCamera,
  toGeo,
  wrapAngle,
  writePose,
  type Geo,
  type GlobeState,
} from './GlobeCamera';

/** Minimum eye height above any surface (m). */
export const MIN_ALTITUDE = 1.7;
/**
 * Outer limit of zooming out: far enough to see the whole observable universe
 * (46.5 Gly radius) as a ball, even on a portrait phone.
 */
export const MAX_DISTANCE = 300 * METERS_PER_GLY;
/** Within this many radii of the focused body's surface, the globe camera is in charge. */
export const GLOBE_RANGE_RADII = 40;
const INERTIA_HALF_LIFE = 0.22; // s

/** Minimum altitude above a body: eye height on rocky bodies, above cloud tops / photosphere otherwise. */
export function minAltitudeFor(body: BodyState): number {
  if (body.id === 'sun') return body.radius * 0.02;
  if (body.id === 'jupiter' || body.id === 'saturn' || body.id === 'uranus' || body.id === 'neptune')
    return 50_000;
  return MIN_ALTITUDE;
}
const ZOOM_RESPONSE = 9; // 1/s – how quickly queued wheel zoom is applied
const PINCH_RESPONSE = 18; // 1/s – pinch zoom follows the fingers more tightly
/** Largest zoom step applied in one frame (natural-log units ≈ 22 % of the distance). */
const MAX_ZOOM_STEP = 0.25;
/** Wheel events further apart than this start a new gesture (new pivot). */
const WHEEL_GESTURE_GAP_MS = 260;
/** Two-finger vertical drag: tilt per pixel of finger travel (rad). */
const TILT_PER_PX = 0.0045;
/** How quickly the view follows a two-finger tilt (1/s): smooth, never steppy. */
const TILT_RESPONSE = 22;
/** Right-button / keyboard turn and tilt rates. */
const TURN_PER_PX = 0.005;
const TILT_PER_PX_MOUSE = 0.004;

/**
 * Largest tilt (angle between the view and straight down, measured at the
 * target) for an altitude: near-horizontal at street level, progressively
 * more top-down higher up (as in Google Earth).
 */
export function maxTiltFor(altitude: number): number {
  const t = smoothstep(Math.log10(3_000), Math.log10(3_000_000), Math.log10(Math.max(altitude, 1)));
  return ((88 - t * (88 - 35)) * Math.PI) / 180;
}

/** Free-mode zoom target (deep space / far from bodies). */
interface FreePivot {
  kind: 'surface' | 'free' | 'target';
  body: BodyState | null;
  deep?: DeepFocus;
  /** Body-fixed point (surface pivots). */
  local: Vector3;
  /** Anchor-frame direction (free pivots). */
  dir: Vector3;
  steer: boolean;
}

type DragMode = 'globe' | 'orbit' | 'look' | 'turn' | null;

const _v = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();
const _axis = new Vector3();
const _q = new Quaternion();
const _m = new Matrix3();
const _up = new Vector3();
const _east = new Vector3();
const _north = new Vector3();

/**
 * Navigation. Near a body (within {@link GLOBE_RANGE_RADII} radii, the body on
 * screen) the camera is a Google-Earth-style rig — target on the surface,
 * distance, heading, tilt — and every gesture changes exactly one of them:
 *
 * - zoom (wheel / pinch): distance only; the target slides toward the point
 *   under the pointer so that point stays put. Heading and tilt never change.
 * - one-finger / left drag: moves the target over the surface (the globe
 *   turns), wherever the drag starts — on the ground it holds the grabbed
 *   point under the finger, on space beside the globe it turns the globe the
 *   same way by the same amount per pixel.
 * - twist / right-drag horizontal: heading only. Two-finger vertical drag /
 *   right-drag vertical: tilt only (clamped).
 *
 * The pose is rebuilt from that state every frame, so the horizon is level
 * by construction. Far out (deep space, no body on screen) the camera is
 * free: zoom glides along the pointer, drags orbit the selected deep-sky
 * object or look around.
 */
export class OrbitController implements GestureHandler {
  enabled = true;
  private pendingZoom = 0;
  private zoomAt = { x: 0, y: 0 };
  private dragMode: DragMode = null;
  private inertia = { mode: null as DragMode, a: 0, b: 0 };
  private lastDragTime = 0;
  /** Globe camera state (null in free mode). */
  private globe: GlobeState | null = null;
  /** Pose last written from the globe state (to notice anyone else moving the camera). */
  private written: { pos: Vector3; q: Quaternion; anchor: string; rotating: boolean } | null = null;
  /** Zoom pivot of the current gesture: a body-fixed surface point (globe) or a free pivot. */
  private globePivot: { body: BodyState; geo: Geo; raised: number } | null | undefined = undefined;
  private freePivot: FreePivot | null = null;
  /** Globe drag: the grabbed surface point (null: dragging on space). */
  private grabGeo: Geo | null = null;
  private grabRaised = 0;
  private grabRef = 0;
  private lastWheel = 0;
  private wheelStart = { x: 0, y: 0 };
  private pinching = false;
  private pinchMode: PinchUpdate['mode'] = null;
  /** Two-finger tilt still to apply (rad), eased per frame. */
  private pendingTilt = 0;
  /** Pose and state when the current one-finger drag began (restored if it becomes a pinch). */
  private dragUndo: { pos: Vector3; q: Quaternion; anchor: string; globe: GlobeState | null } | null = null;
  private pinchRate = 0;
  private lastPinchTime = 0;
  /** The body last flown around (zooming back in from far away prefers it). */
  private homeBody: BodyState | null = null;
  /** How often the globe state was re-derived from the camera (diagnostics). */
  globeSyncs = 0;
  /** Reduced motion: less inertia. */
  reducedMotion = false;
  tapHandler: ((x: number, y: number) => void) | null = null;
  doubleTapHandler: ((x: number, y: number) => void) | null = null;
  longPressHandler: ((x: number, y: number) => void) | null = null;

  constructor(private readonly world: NavWorld) {}

  /** The globe camera state, if the globe rig is in charge (read-only use). */
  get globeState(): Readonly<GlobeState> | null {
    return this.globe;
  }

  /** Stops all queued motion (used when another controller takes over). */
  stop(): void {
    this.pendingZoom = 0;
    this.pendingTilt = 0;
    this.globePivot = undefined;
    this.freePivot = null;
    this.pinching = false;
    this.inertia.mode = null;
    this.dragMode = null;
    this.grabGeo = null;
    this.globe = null;
    this.written = null;
  }

  // ------------------------------------------------------------------ input

  onZoom(amount: number, x: number, y: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    // A new wheel gesture (pause, or the pointer moved) gets a new pivot.
    if (
      now - this.lastWheel > WHEEL_GESTURE_GAP_MS ||
      Math.hypot(x - this.wheelStart.x, y - this.wheelStart.y) > 24
    ) {
      this.resetPivot();
      this.wheelStart = { x, y };
    }
    this.lastWheel = now;
    if (Math.sign(amount) !== Math.sign(this.pendingZoom)) {
      this.pendingZoom = 0;
      this.resetPivot();
    }
    this.pendingZoom = Math.max(-4, Math.min(4, this.pendingZoom + amount));
    this.zoomAt = { x, y };
  }

  onDragStart(button: DragButton, x: number, y: number): void {
    if (!this.enabled) return;
    this.inertia.mode = null;
    // A new drag never zooms or tilts: drop anything still easing out of a pinch.
    this.pendingZoom = 0;
    this.pendingTilt = 0;
    const cam = this.world.camera;
    const g = this.ensureGlobe();
    this.dragUndo = {
      pos: cam.position.clone(),
      q: cam.quaternion.clone(),
      anchor: cam.anchor.body,
      globe: g ? { ...g, target: g.target.clone() } : null,
    };
    this.lastDragTime = performance.now();
    if (button === 'secondary') {
      this.dragMode = g ? 'turn' : 'look';
      return;
    }
    if (g) {
      this.dragMode = 'globe';
      const p = this.surfaceUnder(g, x, y);
      this.grabGeo = p ? toGeo(g.body, p) : null;
      this.grabRaised = p ? raisedHeight(g.body, p) : 0;
      this.grabRef = p ? p.distanceTo(cameraLocal(g.body, cam, this.world.universe).pos) : 0;
      return;
    }
    this.dragMode = this.world.deepFocus() ? 'orbit' : 'look';
  }

  onDrag(button: DragButton, x: number, y: number, dx: number, dy: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    const dt = Math.max((now - this.lastDragTime) / 1000, 1 / 240);
    this.lastDragTime = now;
    if (this.dragMode === 'globe') {
      const g = this.ensureGlobe();
      if (!g) return;
      const before = toGeo(g.body, g.target);
      this.globeDrag(g, x, y, dx, dy);
      const after = toGeo(g.body, g.target);
      this.setInertia('globe', (after.lat - before.lat) / dt, wrapAngle(after.lon - before.lon) / dt);
    } else if (this.dragMode === 'turn' || (button === 'secondary' && this.globe)) {
      const g = this.ensureGlobe();
      if (!g) return;
      this.turn(-dx * TURN_PER_PX);
      this.tiltBy(-dy * TILT_PER_PX_MOUSE);
    } else if (this.dragMode === 'orbit') {
      const k = this.radiansPerPixel();
      this.orbit(-dx * k, -dy * k);
      this.setInertia('orbit', (-dx * k) / dt, (-dy * k) / dt);
    } else if (this.dragMode === 'look') {
      const k = this.radiansPerPixel() * 0.8;
      this.look(dx * k, dy * k);
      this.setInertia('look', (dx * k) / dt, (dy * k) / dt);
    }
  }

  onDragEnd(): void {
    if (performance.now() - this.lastDragTime > 80) this.inertia.mode = null;
    this.dragMode = null;
    this.grabGeo = null;
  }

  /** The first finger's drag was the start of a two-finger gesture: put the camera back. */
  onDragCancel(): void {
    const u = this.dragUndo;
    const cam = this.world.camera;
    if (u && u.anchor === cam.anchor.body) {
      cam.position.copy(u.pos);
      cam.quaternion.copy(u.q);
      if (u.globe && this.globe) {
        this.globe = u.globe;
        this.apply();
      }
    }
    this.dragUndo = null;
    this.inertia.mode = null;
    this.dragMode = null;
    this.grabGeo = null;
  }

  onPinchStart(cx: number, cy: number): void {
    this.inertia.mode = null;
    this.pendingZoom = 0;
    this.zoomAt = { x: cx, y: cy };
    this.resetPivot(); // the zoom pivot is locked where the fingers first touched
    this.pinching = true;
    this.pinchMode = null;
    this.pendingTilt = 0;
    this.pinchRate = 0;
    this.lastPinchTime = performance.now();
  }

  /** Pinch: distance only; twist: heading only; two-finger drag: tilt only. */
  onPinch(u: PinchUpdate): void {
    if (!this.enabled || !u.mode) return;
    const now = performance.now();
    const dt = Math.max((now - this.lastPinchTime) / 1000, 1 / 240);
    this.lastPinchTime = now;
    this.pinchMode = u.mode;
    if (u.mode === 'zoom') {
      if (u.scale > 0 && u.scale !== 1) {
        const z = Math.log(u.scale) * 1.6;
        if (Math.sign(z) !== Math.sign(this.pendingZoom) && this.pendingZoom !== 0) {
          this.pendingZoom = 0;
          this.resetPivot();
        }
        this.pendingZoom = Math.max(-4, Math.min(4, this.pendingZoom + z));
        this.pinchRate = this.pinchRate * 0.6 + (z / dt) * 0.4;
      }
    } else if (u.mode === 'rotate') {
      if (u.rotation !== 0 && this.ensureGlobe()) this.turn(u.rotation);
    } else if (u.mode === 'tilt') {
      this.pendingTilt += -u.tiltPx * TILT_PER_PX; // eased in update()
    }
  }

  onPinchEnd(): void {
    this.pinching = false;
    const recent = performance.now() - this.lastPinchTime < 80;
    if (this.pinchMode === 'zoom' && recent) {
      this.pendingZoom = Math.max(-1, Math.min(1, this.pendingZoom + this.pinchRate * 0.12));
    }
    this.pinchMode = null;
  }

  onTap(x: number, y: number): void {
    this.tapHandler?.(x, y);
  }

  onDoubleTap(x: number, y: number): void {
    this.doubleTapHandler?.(x, y);
  }

  onLongPress(x: number, y: number): void {
    this.inertia.mode = null;
    this.longPressHandler?.(x, y);
  }

  // ----------------------------------------------------------------- update

  update(dt: number, keys: ReadonlySet<string>): void {
    if (!this.enabled) return;
    // Keyboard: arrows turn / tilt near a body, orbit far out; +/- zoom.
    const kr = 1.2 * dt;
    const g0 = keys.size ? this.ensureGlobe() : this.globe;
    if (g0) {
      if (keys.has('ArrowLeft')) this.turn(-kr);
      if (keys.has('ArrowRight')) this.turn(kr);
      if (keys.has('ArrowUp')) this.tiltBy(kr * 0.6);
      if (keys.has('ArrowDown')) this.tiltBy(-kr * 0.6);
    } else {
      if (keys.has('ArrowLeft')) this.orbit(kr, 0);
      if (keys.has('ArrowRight')) this.orbit(-kr, 0);
      if (keys.has('ArrowUp')) this.orbit(0, kr);
      if (keys.has('ArrowDown')) this.orbit(0, -kr);
    }
    if (keys.has('Equal') || keys.has('NumpadAdd'))
      this.onZoom(2.5 * dt, this.world.width / 2, this.world.height / 2);
    if (keys.has('Minus') || keys.has('NumpadSubtract'))
      this.onZoom(-2.5 * dt, this.world.width / 2, this.world.height / 2);

    // Queued zoom: eased, clamped per frame so it can never overshoot.
    if (Math.abs(this.pendingZoom) > 1e-5) {
      const response = this.pinching ? PINCH_RESPONSE : ZOOM_RESPONSE;
      let take = this.pendingZoom * (1 - Math.exp(-response * dt));
      take = Math.max(-MAX_ZOOM_STEP, Math.min(MAX_ZOOM_STEP, take));
      this.pendingZoom -= take;
      this.applyZoom(take, this.zoomAt.x, this.zoomAt.y);
    } else {
      this.pendingZoom = 0;
      if (!this.pinching && performance.now() - this.lastWheel > WHEEL_GESTURE_GAP_MS) this.resetPivot();
    }

    // Two-finger tilt, eased toward the fingers.
    if (Math.abs(this.pendingTilt) > 1e-6) {
      const take = this.pendingTilt * (1 - Math.exp(-TILT_RESPONSE * dt));
      this.pendingTilt -= take;
      if (this.ensureGlobe()) this.tiltBy(take);
      if (Math.abs(this.pendingTilt) <= 1e-6) this.pendingTilt = 0;
    }

    // Inertia
    if (this.inertia.mode && !this.dragMode) {
      const halfLife = this.reducedMotion ? INERTIA_HALF_LIFE * 0.3 : INERTIA_HALF_LIFE;
      const decay = Math.pow(0.5, dt / halfLife);
      this.inertia.a *= decay;
      this.inertia.b *= decay;
      const { a, b } = this.inertia;
      if (this.inertia.mode === 'globe') {
        const g = this.ensureGlobe();
        if (g) this.moveTarget(g, a * dt, b * dt);
        else this.inertia.mode = null;
      } else if (this.inertia.mode === 'orbit') this.orbit(a * dt, b * dt);
      else if (this.inertia.mode === 'look') this.look(a * dt, b * dt);
      if (Math.abs(a) + Math.abs(b) < 1e-7) this.inertia.mode = null;
    }

    // The globe rig (re-derived if anything else moved the camera) follows its
    // body's rotation and keeps clear of terrain.
    if (this.ensureGlobe()) this.apply(dt);
    else this.enforceMinAltitude(dt);
  }

  get isMoving(): boolean {
    return Math.abs(this.pendingZoom) > 1e-4 || this.inertia.mode !== null || this.dragMode !== null;
  }

  // ------------------------------------------------------------- globe rig

  /**
   * The globe state for the camera as it is now — reused while nobody else
   * has moved the camera, else derived afresh (the target is the point on the
   * view's centre line: the ground, or its closest approach to the body).
   * Null far out, near a dominant deep-sky object, or with the body off screen.
   */
  private ensureGlobe(): GlobeState | null {
    const world = this.world;
    if (world.deepFocus()) return this.dropGlobe();
    const focus = world.focusBody();
    const body = focus.body;
    if (focus.altitude > body.radius * GLOBE_RANGE_RADII) return this.dropGlobe();
    if (this.globe && this.globe.body === body && this.poseUnchanged()) return this.globe;
    const cam = world.camera;
    const loc = cameraLocal(body, cam, world.universe);
    const hit = world.pick(cam.position, cam.forward(new Vector3()));
    let target: Vector3 | null =
      hit && hit.body === body
        ? this.toLocal(body, hit.point)
        : (hitSurface(body, loc.pos, loc.forward, 0) ?? closestToCentre(loc.pos, loc.forward));
    if (!target && focus.altitude < body.radius) {
      // Looking above the horizon near the ground: look down to the steepest allowed tilt.
      const { up } = localFrame(body, loc.pos, _up, _east, _north);
      const horiz = loc.forward.clone().addScaledVector(up, -loc.forward.dot(up));
      if (horiz.lengthSq() < 1e-12) horiz.copy(loc.up);
      horiz.normalize();
      const e = Math.PI / 2 - maxTiltFor(focus.altitude);
      const dir = horiz.multiplyScalar(Math.cos(e)).addScaledVector(up, -Math.sin(e));
      target = hitSurface(body, loc.pos, dir, Math.min(0, this.terrainLocalHeight(body)));
    }
    if (!target) return this.dropGlobe();
    this.globe = stateFromCamera(body, target, loc.pos, loc.up);
    this.globeSyncs++;
    this.apply();
    return this.globe;
  }

  private dropGlobe(): null {
    if (this.globe) this.homeBody = this.globe.body;
    this.globe = null;
    this.written = null;
    return null;
  }

  private poseUnchanged(): boolean {
    const w = this.written;
    const cam = this.world.camera;
    if (!w || w.anchor !== cam.anchor.body || w.rotating !== cam.anchor.rotating) return false;
    const scale = Math.max(1, w.pos.length() * 1e-12);
    return cam.position.distanceTo(w.pos) < scale && Math.abs(cam.quaternion.dot(w.q)) > 1 - 1e-12;
  }

  /** Writes the globe pose; keeps the camera above the ground (by distance, never by turning). */
  private apply(dt = 0): void {
    const g = this.globe;
    if (!g) return;
    const world = this.world;
    const cam = world.camera;
    writePose(g, cam, world.universe);
    const minA = this.minAltitudeHere(g.body);
    const alt = world.altitudeAbove(g.body);
    if (alt < minA) {
      const need = minA - alt;
      const lift = alt < minAltitudeFor(g.body) || dt === 0 ? need : need * (1 - Math.exp(-10 * dt));
      g.distance += lift / Math.max(Math.cos(g.tilt), 0.15);
      writePose(g, cam, world.universe);
    }
    this.written = {
      pos: cam.position.clone(),
      q: cam.quaternion.clone(),
      anchor: cam.anchor.body,
      rotating: cam.anchor.rotating,
    };
  }

  private minAltitudeHere(body: BodyState): number {
    const world = this.world;
    if (body.id === 'earth' && world.terrainHeight !== null) return world.terrainHeight + MIN_ALTITUDE;
    return minAltitudeFor(body);
  }

  private terrainLocalHeight(body: BodyState): number {
    return body.id === 'earth' && this.world.terrainHeight !== null ? this.world.terrainHeight : 0;
  }

  private toLocal(body: BodyState, anchorPoint: Vector3): Vector3 {
    const cam = this.world.camera;
    const c = cam.bodyInAnchor(this.world.universe, body, _v3);
    const toLocal = cam.bodyRotationInAnchor(this.world.universe, body, _m).transpose();
    return anchorPoint.clone().sub(c).applyMatrix3(toLocal);
  }

  /** Body-fixed ray through a screen point (camera as currently posed). */
  private localRay(body: BodyState, x: number, y: number): { origin: Vector3; dir: Vector3 } {
    const world = this.world;
    const cam = world.camera;
    const loc = cameraLocal(body, cam, world.universe);
    const toLocal = cam.bodyRotationInAnchor(world.universe, body, _m).transpose();
    return { origin: loc.pos, dir: world.rayFromScreen(x, y).applyMatrix3(toLocal) };
  }

  /** The body's ground under a screen point (3D tiles if loaded, else the globe), body-fixed. */
  private surfaceUnder(g: GlobeState, x: number, y: number): Vector3 | null {
    const world = this.world;
    const hit = world.pickScreen(x, y);
    if (hit && hit.body === g.body) return this.toLocal(g.body, hit.point);
    return null;
  }

  /** Where a screen ray meets the body's surface raised to `h`. */
  private groundAt(g: GlobeState, x: number, y: number, h: number): Vector3 | null {
    const r = this.localRay(g.body, x, y);
    return hitSurface(g.body, r.origin, r.dir, h);
  }

  /** Moves the target by (dLat, dLon) radians, holding its height, distance, heading and tilt. */
  private moveTarget(g: GlobeState, dLat: number, dLon: number): void {
    const geo = toGeo(g.body, g.target);
    geo.lat = Math.max(-1.56, Math.min(1.56, geo.lat + dLat));
    geo.lon = wrapAngle(geo.lon + dLon);
    fromGeo(g.body, geo, g.target);
    this.apply();
  }

  /** Is the target a point on (or near) the ground, rather than in space beside the body? */
  private targetOnGround(g: GlobeState): boolean {
    return toGeo(g.body, g.target).h < g.body.radius * 0.02;
  }

  /**
   * Zoom = distance only. The target slides toward the point under the
   * pointer so that point stays put; heading and tilt are untouched.
   * Returns false when the free camera should take over (leaving the globe's
   * range, or the view's centre is in space beside the body).
   */
  private globeZoom(g: GlobeState, z: number, x: number, y: number): boolean {
    if (!this.targetOnGround(g)) return false;
    const world = this.world;
    if (this.globePivot === undefined) {
      const p = this.surfaceUnder(g, x, y);
      this.globePivot = p ? { body: g.body, geo: toGeo(g.body, p), raised: raisedHeight(g.body, p) } : null;
    }
    const tGeo = toGeo(g.body, g.target);
    const minD = Math.max(this.minAltitudeHere(g.body) - tGeo.h, MIN_ALTITUDE) * 1.2;
    let d1 = g.distance * Math.exp(-z);
    if (z > 0) d1 = Math.max(d1, Math.min(minD, g.distance));
    if (z < 0 && world.altitudeAbove(g.body) * Math.exp(-z) > g.body.radius * GLOBE_RANGE_RADII) {
      this.dropGlobe();
      return false;
    }
    const k = d1 / g.distance;
    const P = this.globePivot;
    if (P && P.body === g.body) {
      tGeo.lat += (P.geo.lat - tGeo.lat) * (1 - k);
      tGeo.lon = wrapAngle(tGeo.lon + wrapAngle(P.geo.lon - tGeo.lon) * (1 - k));
      tGeo.h += (P.geo.h - tGeo.h) * (1 - k);
      fromGeo(g.body, tGeo, g.target);
    }
    g.distance = d1;
    this.apply();
    if (P && P.body === g.body) {
      // On a curved body: nudge the target until the pivot is exactly under the pointer again.
      for (let i = 0; i < 10; i++) {
        const Q = this.groundAt(g, x, y, P.raised);
        if (!Q) break;
        const q = toGeo(g.body, Q);
        const dLat = P.geo.lat - q.lat;
        const dLon = wrapAngle(P.geo.lon - q.lon);
        if (Math.abs(dLat) + Math.abs(dLon) < 1e-14) break;
        this.moveTarget(g, dLat, dLon);
      }
    }
    return true;
  }

  /**
   * One-finger drag: the globe turns under the finger. On the ground the
   * grabbed point follows the finger (ground speed capped near the horizon);
   * on space beside the globe the target moves by the same amount per pixel as
   * at the screen centre, in the same direction.
   */
  private globeDrag(g: GlobeState, x: number, y: number, dx: number, dy: number): void {
    const G = this.grabGeo;
    if (G && this.targetOnGround(g)) {
      const start = toGeo(g.body, g.target);
      let ok = false;
      for (let i = 0; i < 3; i++) {
        const Q = this.groundAt(g, x, y, this.grabRaised);
        if (!Q) break;
        ok = true;
        const q = toGeo(g.body, Q);
        const dLat = G.lat - q.lat;
        const dLon = wrapAngle(G.lon - q.lon);
        if (Math.abs(dLat) + Math.abs(dLon) < 1e-14) break;
        this.moveTarget(g, dLat, dLon);
      }
      if (ok) {
        // Cap the step: a pixel near the horizon spans kilometres.
        const now = toGeo(g.body, g.target);
        const dLat = now.lat - start.lat;
        const dLon = wrapAngle(now.lon - start.lon);
        const step = Math.hypot(dLat, dLon * Math.cos(start.lat));
        const alt = Math.max(this.world.altitudeAbove(g.body), MIN_ALTITUDE);
        const ref = Math.max(alt, Math.min(this.grabRef, alt * 8));
        const R = g.body.radius + start.h;
        const maxStep = (2.5 * ref * this.radiansPerPixel() * Math.max(Math.hypot(dx, dy), 1)) / R;
        if (step > maxStep) {
          start.lat += (dLat * maxStep) / step;
          start.lon = wrapAngle(start.lon + (dLon * maxStep) / step);
          fromGeo(g.body, start, g.target);
          this.apply();
        }
        return;
      }
    }
    this.pixelDrag(g, dx, dy);
  }

  /** Moves the target as if the finger dragged the ground at the screen centre. */
  private pixelDrag(g: GlobeState, dx: number, dy: number): void {
    const { up, east, north } = localFrame(g.body, g.target, _up, _east, _north);
    const h = _v.copy(north).multiplyScalar(Math.cos(g.heading)).addScaledVector(east, Math.sin(g.heading));
    const right = _v2.crossVectors(h, up).normalize();
    const mpp = g.distance * this.radiansPerPixel();
    // Content follows the finger: the target moves the opposite way.
    const move = _axis
      .copy(right)
      .multiplyScalar(-dx * mpp)
      .addScaledVector(h, dy * mpp);
    const geo = toGeo(g.body, g.target);
    const r = Math.max(g.target.length(), 1);
    this.moveTarget(g, move.dot(north) / r, move.dot(east) / (r * Math.max(Math.cos(geo.lat), 0.02)));
  }

  /** Heading only (radians; positive turns the view to the right). */
  turn(dHeading: number): void {
    const g = this.globe ?? this.ensureGlobe();
    if (!g) return;
    g.heading = wrapAngle(g.heading - dHeading);
    this.apply();
  }

  /** Tilt only (radians; positive toward the horizon), clamped to the altitude's range and the ground. */
  tiltBy(dTilt: number): void {
    const g = this.globe ?? this.ensureGlobe();
    if (!g) return;
    const alt = Math.max(this.world.altitudeAbove(g.body), MIN_ALTITUDE);
    const clear = this.minAltitudeHere(g.body) - toGeo(g.body, g.target).h + 0.3;
    const groundLimit = Math.acos(Math.max(-1, Math.min(1, clear / Math.max(g.distance, 1e-3))));
    const max = Math.min(maxTiltFor(alt), groundLimit);
    let t = g.tilt + dTilt;
    if (dTilt > 0) t = Math.min(t, Math.max(max, g.tilt)); // never further past the limit
    t = Math.max(0, t);
    g.tilt = t;
    this.apply();
  }

  // ------------------------------------------------------------- zoom (both rigs)

  private resetPivot(): void {
    this.globePivot = undefined;
    this.freePivot = null;
  }

  /**
   * Zoom by `z` natural-log units toward (z > 0) or away from (z < 0) the
   * screen point. Near a body: the globe rig (distance only). Far out: the
   * free camera moves along the pointer ray (deep-sky targets: toward them),
   * and zooming out backs straight away — never turning the view.
   */
  applyZoom(z: number, x: number, y: number): void {
    const g = this.ensureGlobe();
    if (g && this.globeZoom(g, z, x, y)) return;
    this.freeZoom(z, x, y);
    this.enforceMinAltitude();
  }

  private freeZoom(z: number, x: number, y: number): void {
    const world = this.world;
    const cam = world.camera;
    const nearest = world.nearestBody();
    const focus = world.focusBody();
    if (z > 0) {
      this.freePivot ??= this.chooseFreePivot(x, y);
      if (this.freePivot.kind === 'free')
        this.freePivot = this.deepPivot(this.freePivot.dir, x, y) ?? this.freePivot;
      const p = this.freePivot;
      if (p.kind === 'target' && p.deep) {
        // Deep-sky object: approach its centre, stop at its own distance.
        const target = cam.helioToAnchor(p.deep.position(_v3), _v3);
        const toT = target.sub(cam.position);
        const dist = toT.length();
        if (dist <= 0) return;
        const dir = toT.divideScalar(dist);
        if (p.steer) this.steerToward(dir, z);
        const next = Math.max(dist * Math.exp(-z), Math.min(p.deep.minDist, dist));
        cam.position.addScaledVector(dir, dist - next);
        return;
      }
      if (p.kind === 'free' || !p.body) {
        const deep = world.deepFocus();
        const s = Math.max(
          Math.min(nearest.altitude, focus.altitude, deep ? deep.distance * 0.5 : Infinity),
          MIN_ALTITUDE,
        );
        cam.position.addScaledVector(p.dir, s * (1 - Math.exp(-z)));
        // Gliding into the void must not carry us past the edge of everything.
        const out = world.focusBody();
        if (out.altitude > MAX_DISTANCE) {
          const fromC = _v.copy(cam.position).sub(out.centre).normalize();
          cam.position.copy(out.centre).addScaledVector(fromC, MAX_DISTANCE + out.body.radius);
        }
        return;
      }
      // A body's surface under the pointer: straight along the ray (it stays under the pointer).
      const c = cam.bodyInAnchor(world.universe, p.body, _v2);
      const target = _v3
        .copy(p.local)
        .applyMatrix3(cam.bodyRotationInAnchor(world.universe, p.body, _m))
        .add(c);
      const toP = target.sub(cam.position);
      const dist = toP.length();
      if (dist <= 0) return;
      const dir = toP.divideScalar(dist);
      const next = Math.max(dist * Math.exp(-z), Math.min(minAltitudeFor(p.body) * 1.5, dist));
      cam.position.addScaledVector(dir, dist - next);
      return;
    }
    const deep = world.deepFocus();
    if (deep) {
      _v.copy(cam.position).sub(deep.centre);
      const len = _v.length();
      if (len > 0) cam.position.copy(deep.centre).addScaledVector(_v.divideScalar(len), len * Math.exp(-z));
      return;
    }
    // Straight back along the pointer ray: whatever is under the pointer stays
    // there (no turning), and zooming back in retraces the same path.
    const alt = Math.max(focus.altitude, MIN_ALTITUDE);
    const back = Math.min(alt * (Math.exp(-z) - 1), Math.max(MAX_DISTANCE - alt, 0));
    cam.position.addScaledVector(world.rayFromScreen(x, y, _v), -back);
  }

  private chooseFreePivot(x: number, y: number): FreePivot {
    const world = this.world;
    const cam = world.camera;
    const dir = world.rayFromScreen(x, y);
    const hit = world.pick(cam.position, dir);
    const deep = this.deepPivot(dir, x, y);
    if (deep && (!hit || hit.distance > world.deepFocus()!.distance)) return deep;
    if (hit)
      return { kind: 'surface', body: hit.body, local: this.toLocal(hit.body, hit.point), dir, steer: false };
    // Zoom magnetism: a body just beside the pointer (too small to hit) is the
    // target; moving straight toward it keeps it where it is on screen.
    const snap = world.snapTarget(dir, 28, this.homeBody);
    if (snap) {
      const h = world.pick(cam.position, snap.dir);
      if (h) {
        const local = this.toLocal(h.body, h.point);
        return { kind: 'surface', body: h.body, local, dir: snap.dir, steer: false };
      }
    }
    return { kind: 'free', body: null, local: new Vector3(), dir, steer: false };
  }

  /** Target pivot for the deep-sky focus when it dominates the view and lies near the pointer. */
  private deepPivot(dir: Vector3, x: number, y: number): FreePivot | null {
    const world = this.world;
    const deep = world.deepFocus();
    if (!deep) return null;
    const scr = world.projectToScreen(deep.centre);
    if (!scr) return null;
    const ppr = world.height / 2 / Math.tan(((world.camera.fovY / 2) * Math.PI) / 180);
    const angR = Math.atan(deep.focus.radius / Math.max(deep.distance, 1e-9));
    const tol = Math.max(Math.min(world.width, world.height) * 0.3, angR * ppr * 1.2);
    if (Math.hypot(scr.x - x, scr.y - y) > tol) return null;
    const toT = _v2.copy(deep.centre).sub(world.camera.position).normalize();
    const off = toT.angleTo(dir);
    return {
      kind: 'target',
      body: null,
      deep: deep.focus,
      local: new Vector3(),
      dir,
      steer: off > Math.min(angR * 0.5, 0.02),
    };
  }

  /** Deep space only: turns the view toward a star / galaxy being zoomed into. */
  private steerToward(dir: Vector3, z: number): void {
    const cam = this.world.camera;
    const fwd = cam.forward(_v2);
    const angle = fwd.angleTo(dir);
    if (angle < 1e-6) return;
    _q.setFromUnitVectors(fwd, dir);
    const t = Math.min(1, (1 - Math.exp(-z * 2.5)) * Math.min(1, 0.25 / angle + 0.3));
    cam.quaternion.premultiply(new Quaternion().slerp(_q, t)).normalize();
  }

  // ------------------------------------------------------------- free camera

  /** Rotates the camera around the selected deep-sky object (or the dominant body). */
  orbit(yaw: number, pitch: number): void {
    const cam = this.world.camera;
    const centre = this.world.deepFocus()?.centre ?? this.world.focusBody().centre;
    if (yaw !== 0) this.rotateCameraAbout(centre, cam.up(_axis), yaw);
    if (pitch !== 0) this.rotateCameraAbout(centre, cam.right(_axis), pitch);
  }

  /** Looks around in place (deep space, nothing to orbit). */
  look(yaw: number, pitch: number): void {
    const cam = this.world.camera;
    if (yaw !== 0) cam.quaternion.premultiply(_q.setFromAxisAngle(cam.up(_axis), yaw));
    if (pitch !== 0) cam.quaternion.premultiply(_q.setFromAxisAngle(cam.right(_axis), pitch));
    cam.quaternion.normalize();
  }

  // ---------------------------------------------------------------- helpers

  private setInertia(mode: DragMode, a: number, b: number): void {
    if (this.inertia.mode === mode) {
      this.inertia.a = this.inertia.a * 0.5 + a * 0.5;
      this.inertia.b = this.inertia.b * 0.5 + b * 0.5;
    } else {
      this.inertia = { mode, a, b };
    }
  }

  private radiansPerPixel(): number {
    return (this.world.camera.fovY * Math.PI) / 180 / this.world.height;
  }

  private rotateCameraAbout(pivot: Vector3, axis: Vector3, angle: number): void {
    const cam = this.world.camera;
    _q.setFromAxisAngle(_v2.copy(axis).normalize(), angle);
    cam.position.sub(pivot).applyQuaternion(_q).add(pivot);
    cam.quaternion.premultiply(_q).normalize();
  }

  /**
   * Soft collision for the free camera (and free flight): never below
   * MIN_ALTITUDE (or terrain) above the nearest body.
   */
  enforceMinAltitude(dt = 1 / 60): void {
    const world = this.world;
    const nearest = world.nearestBody();
    const hard = minAltitudeFor(nearest.body);
    let min = hard;
    if (nearest.body.id === 'earth' && world.terrainHeight !== null) min = world.terrainHeight + MIN_ALTITUDE;
    const alt = world.altitudeAbove(nearest.body);
    if (alt < min) {
      const up = world.upAt(nearest.body, world.camera.position, new Vector3());
      const lift = alt < hard ? min - alt : (min - alt) * (1 - Math.exp(-10 * dt));
      world.camera.position.addScaledVector(up, lift);
    }
  }
}
