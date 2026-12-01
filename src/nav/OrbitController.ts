import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import type { BodyState } from '../engine/Universe';
import { smoothstep } from '../engine/lod';
import { METERS_PER_GLY } from '../engine/units';
import type { DragButton, GestureHandler } from './InputManager';
import type { PinchUpdate } from './pinchGesture';
import type { DeepFocus, NavWorld } from './NavWorld';

/** Minimum eye height above any surface (m). */
export const MIN_ALTITUDE = 1.7;
/**
 * Outer limit of zooming out: far enough to see the whole observable universe
 * (46.5 Gly radius) as a ball, even on a portrait phone.
 */
export const MAX_DISTANCE = 300 * METERS_PER_GLY;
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
/** Highest the view may look above the horizon (rad, ≈ 11°). */
const MAX_VIEW_ELEVATION = 0.03;
/** How quickly the view follows a two-finger tilt (1/s): smooth, never steppy. */
const TILT_RESPONSE = 22;

/**
 * Largest tilt (angle between the view and straight down, measured at the
 * ground point being looked at) for an altitude: near-horizontal at street
 * level, progressively more top-down higher up (as in Google Earth).
 */
export function maxTiltFor(altitude: number): number {
  const t = smoothstep(Math.log10(3_000), Math.log10(3_000_000), Math.log10(Math.max(altitude, 1)));
  return ((88 - t * (88 - 35)) * Math.PI) / 180;
}

/**
 * Where a zoom gesture is heading, fixed when the gesture starts (no
 * re-raycasting while tiles stream in). Surface pivots are stored in the
 * body's own frame so they turn with it.
 */
interface ZoomPivot {
  kind: 'surface' | 'free' | 'target';
  body: BodyState | null;
  /** Deep-sky object to approach (target pivots). */
  deep?: DeepFocus;
  /** Body-fixed offset from the body centre (surface pivots). */
  local: Vector3;
  /** Anchor-frame direction (free pivots: zooming into empty space). */
  dir: Vector3;
  /** Pivot is off the pointer ray (return-to-origin / snapped body): turn toward it gently. */
  steer: boolean;
}

type DragMode = 'grab' | 'orbit' | 'tilt' | null;

const _v = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();
const _axis = new Vector3();
const _tmp = new Vector3();
const _aim = new Vector3();
const _pivotPos = new Vector3();
const _pivotDir = new Vector3();
const _upAim = new Vector3();
const _rightAim = new Vector3();
const _pa = new Vector3();
const _pb = new Vector3();

/** Signed angle turning `a` toward `b` about `axis` (both projected onto the plane normal to it). */
function signedAngleAbout(a: Vector3, b: Vector3, axis: Vector3): number {
  const pa = _pa.copy(a).addScaledVector(axis, -a.dot(axis));
  const pb = _pb.copy(b).addScaledVector(axis, -b.dot(axis));
  if (pa.lengthSq() < 1e-18 || pb.lengthSq() < 1e-18) return 0;
  return Math.atan2(pa.clone().cross(pb).dot(axis), pa.dot(pb));
}
const _m4 = new Matrix4();
const _q = new Quaternion();
const _m = new Matrix3();
const _mt = new Matrix3();
const Z = new Vector3(0, 0, 1);

/**
 * Default navigation: zoom to cursor with distance-scaled speed, grab-and-spin
 * bodies, orbit in empty space, tilt/turn with the secondary button or two
 * fingers. Every motion eases and has inertia.
 */
export class OrbitController implements GestureHandler {
  enabled = true;
  private pendingZoom = 0;
  private zoomAt = { x: 0, y: 0 };
  private dragMode: DragMode = null;
  private grab: { body: BodyState; radius: number; lon: number; lat: number; distance: number } | null = null;
  private inertia = { mode: null as DragMode, a: 0, b: 0, body: null as BodyState | null };
  private lastDragTime = 0;
  private pinchPivot: { x: number; y: number } | null = null;
  /** Zoom pivot of the current gesture. */
  private pivot: ZoomPivot | null = null;
  private lastWheel = 0;
  private wheelStart = { x: 0, y: 0 };
  private pinching = false;
  /** Action the current two-finger gesture was locked to. */
  private pinchMode: PinchUpdate['mode'] = null;
  /** Two-finger tilt still to apply (rad), eased per frame. */
  private pendingTilt = 0;
  /** Camera pose when the current one-finger drag began (undone if it becomes a pinch). */
  private dragUndo: { pos: Vector3; q: Quaternion; anchor: string } | null = null;
  /** Smoothed pinch zoom rate (ln units / s) for release inertia. */
  private pinchRate = 0;
  private lastPinchTime = 0;
  /** Tilt/turn pivot fixed for the current gesture. */
  private tiltPivot: { point: Vector3; body: BodyState } | null = null;
  /**
   * Body a zoom-out started from. The zoom stays centred on it at every scale
   * (Powers-of-Ten style) and a zoom back in converges on it again.
   */
  private zoomFocus: BodyState | null = null;
  /** Surface point (body-fixed) under the camera when the zoom-out began. */
  private zoomOrigin: Vector3 | null = null;
  /** Reduced motion: less inertia. */
  reducedMotion = false;
  /** Tap callback (selection / fly-to are handled by the engine). */
  tapHandler: ((x: number, y: number) => void) | null = null;
  doubleTapHandler: ((x: number, y: number) => void) | null = null;
  longPressHandler: ((x: number, y: number) => void) | null = null;

  constructor(private readonly world: NavWorld) {}

  /** Stops all queued motion (used when another controller takes over). */
  stop(): void {
    this.zoomFocus = null;
    this.pendingZoom = 0;
    this.pivot = null;
    this.tiltPivot = null;
    this.pinching = false;
    this.inertia.mode = null;
    this.dragMode = null;
    this.grab = null;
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
      this.pivot = null;
      this.wheelStart = { x, y };
    }
    this.lastWheel = now;
    // Changing direction cancels the queued remainder (feels more direct).
    if (Math.sign(amount) !== Math.sign(this.pendingZoom)) {
      this.pendingZoom = 0;
      this.pivot = null;
    }
    this.pendingZoom = Math.max(-4, Math.min(4, this.pendingZoom + amount));
    this.zoomAt = { x, y };
  }

  onDragStart(button: DragButton, x: number, y: number): void {
    if (!this.enabled) return;
    this.inertia.mode = null;
    this.zoomFocus = null;
    // A new one-finger drag never zooms: drop any zoom still easing out of a pinch.
    this.pendingZoom = 0;
    this.pendingTilt = 0;
    const cam = this.world.camera;
    this.dragUndo = { pos: cam.position.clone(), q: cam.quaternion.clone(), anchor: cam.anchor.body };
    this.lastDragTime = performance.now();
    if (button === 'secondary') {
      this.dragMode = 'tilt';
      this.lockTiltPivot();
      return;
    }
    this.startGrab(x, y);
  }

  /**
   * Starts dragging the ground under (x, y). Near a body a drag on the sky
   * grabs the horizon instead (so it still pans, level); far out in space it
   * orbits.
   */
  private startGrab(x: number, y: number): void {
    const world = this.world;
    const hit = world.pickScreen(x, y);
    if (hit) {
      const ll = this.bodyLonLat(hit.body, hit.point);
      this.grab = { body: hit.body, radius: ll.r, lon: ll.lon, lat: ll.lat, distance: hit.distance };
      this.dragMode = 'grab';
      return;
    }
    const nearest = world.nearestBody();
    if (world.deepFocus() === null && nearest.altitude < nearest.body.radius * 3) {
      const cam = world.camera;
      const dir = world.rayFromScreen(x, y);
      const oc = _v.copy(cam.position).sub(nearest.centre);
      const point = cam.position
        .clone()
        .addScaledVector(dir, Math.max(-oc.dot(dir), 0))
        .sub(nearest.centre)
        .setLength(nearest.body.radius)
        .add(nearest.centre);
      const ll = this.bodyLonLat(nearest.body, point);
      this.grab = {
        body: nearest.body,
        radius: ll.r,
        lon: ll.lon,
        lat: ll.lat,
        distance: point.distanceTo(cam.position),
      };
      this.dragMode = 'grab';
      return;
    }
    this.dragMode = 'orbit';
  }

  onDrag(button: DragButton, x: number, y: number, dx: number, dy: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    const dt = Math.max((now - this.lastDragTime) / 1000, 1 / 240);
    this.lastDragTime = now;
    if (this.dragMode === 'grab' && this.grab) {
      const d = this.applyGrab(x, y, Math.hypot(dx, dy));
      if (d) this.setInertia('grab', d.dLon / dt, d.dLat / dt, this.grab.body);
    } else if (this.dragMode === 'orbit') {
      const k = this.radiansPerPixel();
      this.orbit(-dx * k, -dy * k);
      this.setInertia('orbit', (-dx * k) / dt, (-dy * k) / dt, null);
    } else if (this.dragMode === 'tilt' || button === 'secondary') {
      this.tilt(-dx * 0.005, -dy * 0.004);
      this.setInertia('tilt', (-dx * 0.005) / dt, (-dy * 0.004) / dt, null);
    }
  }

  onDragEnd(): void {
    // If the pointer rested before release, drop inertia.
    if (performance.now() - this.lastDragTime > 80) this.inertia.mode = null;
    this.dragMode = null;
    this.grab = null;
    if (this.inertia.mode !== 'tilt') this.tiltPivot = null;
  }

  onPinchStart(cx: number, cy: number): void {
    this.inertia.mode = null;
    this.pendingZoom = 0;
    this.pinchPivot = { x: cx, y: cy };
    this.zoomAt = { x: cx, y: cy };
    // Pivots are locked where the fingers first touched.
    this.pivot = null;
    this.lockTiltPivot();
    this.pinching = true;
    this.pinchMode = null;
    this.pendingTilt = 0;
    this.pinchRate = 0;
    this.lastPinchTime = performance.now();
  }

  /** The first finger's drag was the start of a two-finger gesture: put the camera back. */
  onDragCancel(): void {
    const u = this.dragUndo;
    const cam = this.world.camera;
    if (u && u.anchor === cam.anchor.body) {
      cam.position.copy(u.pos);
      cam.quaternion.copy(u.q);
    }
    this.dragUndo = null;
    this.inertia.mode = null;
    this.dragMode = null;
    this.grab = null;
  }

  /**
   * Two fingers: the recogniser locks each gesture to one action — pinch
   * zooms toward the point first touched, twist turns the heading, dragging
   * both fingers up or down tilts. Two fingers never pan.
   */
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
          this.pivot = null; // reversing direction re-picks the point under the fingers
        }
        this.pendingZoom = Math.max(-4, Math.min(4, this.pendingZoom + z));
        this.pinchRate = this.pinchRate * 0.6 + (z / dt) * 0.4;
      }
    } else if (u.mode === 'rotate') {
      if (u.rotation !== 0) this.tilt(u.rotation, 0);
    } else if (u.mode === 'tilt') {
      // Eased in update(): follows the fingers smoothly whatever the touch event rate.
      this.pendingTilt += -u.tiltPx * TILT_PER_PX;
    }
  }

  onPinchEnd(): void {
    this.pinchPivot = null;
    this.pinching = false;
    const recent = performance.now() - this.lastPinchTime < 80;
    // Release inertia: carry on briefly at the last pinch speed.
    if (this.pinchMode === 'zoom' && recent) {
      this.pendingZoom = Math.max(-1, Math.min(1, this.pendingZoom + this.pinchRate * 0.12));
    }
    this.pinchMode = null;
    // The tilt pivot stays until the eased tilt has caught up (see update()).
    if (Math.abs(this.pendingTilt) < 1e-5) this.tiltPivot = null;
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
    // Level first: the zoom below then re-aims its pivot under the pointer exactly.
    this.levelHorizon();
    // Keyboard orbit/zoom
    const kr = 1.2 * dt;
    if (keys.has('ArrowLeft')) this.orbit(kr, 0);
    if (keys.has('ArrowRight')) this.orbit(-kr, 0);
    if (keys.has('ArrowUp')) this.orbit(0, kr);
    if (keys.has('ArrowDown')) this.orbit(0, -kr);
    if (keys.has('Equal') || keys.has('NumpadAdd'))
      this.onZoom(2.5 * dt, this.world.width / 2, this.world.height / 2);
    if (keys.has('Minus') || keys.has('NumpadSubtract'))
      this.onZoom(-2.5 * dt, this.world.width / 2, this.world.height / 2);

    // Queued zoom: eased (damped), clamped per frame so it can never overshoot.
    if (Math.abs(this.pendingZoom) > 1e-5) {
      const response = this.pinching ? PINCH_RESPONSE : ZOOM_RESPONSE;
      let take = this.pendingZoom * (1 - Math.exp(-response * dt));
      take = Math.max(-MAX_ZOOM_STEP, Math.min(MAX_ZOOM_STEP, take));
      this.pendingZoom -= take;
      this.applyZoom(take, this.zoomAt.x, this.zoomAt.y);
    } else {
      this.pendingZoom = 0;
      // Gesture over: the next zoom picks a fresh pivot.
      if (!this.pinching && performance.now() - this.lastWheel > WHEEL_GESTURE_GAP_MS) this.pivot = null;
    }

    // Two-finger tilt, eased toward the fingers.
    if (Math.abs(this.pendingTilt) > 1e-6) {
      const take = this.pendingTilt * (1 - Math.exp(-TILT_RESPONSE * dt));
      this.pendingTilt -= take;
      this.tilt(0, take);
      if (Math.abs(this.pendingTilt) <= 1e-6) {
        this.pendingTilt = 0;
        if (!this.pinching) this.tiltPivot = null;
      }
    }

    // Inertia
    if (this.inertia.mode && !this.dragMode) {
      const halfLife = this.reducedMotion ? INERTIA_HALF_LIFE * 0.3 : INERTIA_HALF_LIFE;
      const decay = Math.pow(0.5, dt / halfLife);
      this.inertia.a *= decay;
      this.inertia.b *= decay;
      const { a, b } = this.inertia;
      if (this.inertia.mode === 'grab' && this.inertia.body)
        this.rotateAboutBody(this.inertia.body, a * dt, b * dt);
      else if (this.inertia.mode === 'orbit') this.orbit(a * dt, b * dt);
      else if (this.inertia.mode === 'tilt') this.tilt(a * dt, b * dt);
      if (Math.abs(a) + Math.abs(b) < 1e-4) {
        this.inertia.mode = null;
        if (!this.dragMode && !this.pinching) this.tiltPivot = null;
      }
    }
    this.enforceMinAltitude(dt);
  }

  /**
   * Keeps the horizon level (no roll) near a body: the camera's right axis is
   * kept horizontal while its view direction is left untouched. Looking
   * (almost) straight down or up there is no horizon to level.
   */
  levelHorizon(): void {
    const world = this.world;
    const nearest = world.nearestBody();
    if (nearest.altitude > nearest.body.radius * 4 || world.deepFocus()) return;
    const cam = world.camera;
    const up = world.upAt(nearest.body, cam.position, _v);
    const fwd = cam.forward(_v2);
    if (Math.abs(fwd.dot(up)) > 0.985) return;
    const right = _axis.crossVectors(fwd, up).normalize();
    const camUp = _v3.crossVectors(right, fwd).normalize();
    if (cam.up(_tmp).dot(camUp) > 1 - 1e-12) return; // already level
    _m4.makeBasis(right, camUp, fwd.negate());
    cam.quaternion.setFromRotationMatrix(_m4).normalize();
  }

  get isMoving(): boolean {
    return Math.abs(this.pendingZoom) > 1e-4 || this.inertia.mode !== null || this.dragMode !== null;
  }

  // ------------------------------------------------------------- operations

  /**
   * Zoom by `z` natural-log units toward (z > 0) or away from (z < 0) the
   * screen point. Zooming in keeps the point under the cursor fixed; zooming
   * out rises away from the nearest body and gently turns the view toward it,
   * so a long zoom-out frames Earth → Solar System → Galaxy like Powers of Ten.
   */
  applyZoom(z: number, x: number, y: number): void {
    const world = this.world;
    const cam = world.camera;
    const nearest = world.nearestBody();
    const focus = world.focusBody();
    if (z > 0) {
      this.pivot ??= this.choosePivot(x, y);
      // A free glide that reaches a selected star or galaxy locks onto it.
      if (this.pivot.kind === 'free') this.pivot = this.deepPivot(this.pivot.dir, x, y) ?? this.pivot;
      const p = this.pivot;
      if (p.kind === 'target' && p.deep) {
        // Deep-sky object: approach its centre, stop at its own distance
        // (a few radii from a star, a galaxy filling the view).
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
        // Empty space: glide along the pointer direction, scaled by the distance
        // to the nearest body (or the deep-sky focus, so it is never overshot).
        const deep = world.deepFocus();
        const s = Math.max(
          Math.min(nearest.altitude, focus.altitude, deep ? deep.distance * 0.5 : Infinity),
          MIN_ALTITUDE,
        );
        cam.position.addScaledVector(p.dir, s * (1 - Math.exp(-z)));
        return;
      }
      const target = this.pivotInAnchor(p, _pivotPos);
      const toP = _pivotDir.copy(target).sub(cam.position);
      const dist = toP.length();
      if (dist <= 0) return;
      const dir = toP.divideScalar(dist);
      if (p.steer) this.steerToward(dir, z);
      const minDist = minAltitudeFor(p.body) * 1.5;
      const next = Math.max(dist * Math.exp(-z), Math.min(minDist, dist));
      cam.position.addScaledVector(dir, dist - next);
      if (!p.steer) this.keepUnderPointer(target, x, y);
      return;
    }
    // Zoom out from a dominant deep-sky object: straight back from its centre.
    const deep = world.deepFocus();
    if (deep) {
      this.zoomFocus = null;
      this.zoomOrigin = null;
      _v.copy(cam.position).sub(deep.centre);
      const len = _v.length();
      if (len > 0) cam.position.copy(deep.centre).addScaledVector(_v.divideScalar(len), len * Math.exp(-z));
      return;
    }
    // Zoom out near a body: back away from the point under the pointer, which
    // stays exactly where it is on screen (no drift, no turning).
    if (!this.pivot) {
      const hit = world.pick(cam.position, world.rayFromScreen(x, y));
      this.pivot = hit
        ? this.surfacePivot(hit.body, hit.point, false)
        : { kind: 'free', body: null, local: new Vector3(), dir: new Vector3(), steer: false };
    }
    const op = this.pivot;
    if (op.kind === 'surface' && op.body && world.altitudeAbove(op.body) < op.body.radius * 2) {
      const target = this.pivotInAnchor(op, _pivotPos);
      _v.copy(cam.position).sub(target);
      const len = _v.length();
      if (len > 0) cam.position.copy(target).addScaledVector(_v.divideScalar(len), len * Math.exp(-z));
      this.keepUnderPointer(target, x, y);
      // Zooming back in returns to this point.
      this.zoomFocus = op.body;
      this.zoomOrigin = op.local.clone();
      return;
    }
    // Further out (or nothing under the pointer): radial rise from the zoom-focus (or dominant) body's centre.
    if (!this.zoomFocus) {
      this.zoomFocus = focus.body;
      // Remember the surface point below us (body-fixed) for the way back.
      const c = cam.bodyInAnchor(world.universe, focus.body, new Vector3());
      const rot = cam.bodyRotationInAnchor(world.universe, focus.body, new Matrix3()).transpose();
      const local = cam.position.clone().sub(c).applyMatrix3(rot);
      this.zoomOrigin = local;
    }
    focus.body = this.zoomFocus;
    focus.centre = cam.bodyInAnchor(world.universe, focus.body, new Vector3());
    focus.altitude = Math.max(world.altitudeAbove(focus.body), 0);
    const alt = Math.max(focus.altitude, MIN_ALTITUDE);
    const newAlt = Math.min(alt * Math.exp(-z), MAX_DISTANCE);
    _v.copy(cam.position).sub(focus.centre);
    const len = _v.length();
    if (len > 0) cam.position.copy(focus.centre).addScaledVector(_v.divideScalar(len), len + (newAlt - alt));
    // Far out, relax the view toward the body so a long zoom-out frames it
    // (none while the ground fills the view).
    const R = focus.body.radius;
    const w = smoothstep(Math.log(2 * R), Math.log(10 * R), Math.log(newAlt));
    const alpha = (1 - Math.exp(z * 1.1)) * w;
    if (alpha > 0) {
      const fwd = cam.forward(_v2);
      const toBody = _v.copy(focus.centre).sub(cam.position).normalize();
      _q.setFromUnitVectors(fwd, toBody);
      const target = _q.clone().multiply(cam.quaternion);
      cam.quaternion.slerp(target, alpha).normalize();
    }
  }

  /**
   * Picks the zoom-in pivot once per gesture: the surface under the pointer
   * (3D tiles, else the globe), else — pointer in empty space near the centre
   * after a long zoom-out — the spot the zoom-out started from, else a body
   * just beside the pointer, else free flight along the pointer ray.
   */
  private choosePivot(x: number, y: number): ZoomPivot {
    const world = this.world;
    const cam = world.camera;
    const dir = world.rayFromScreen(x, y);
    const hit = world.pick(cam.position, dir);
    // A selected star / galaxy near the pointer that dominates the view.
    const deep = this.deepPivot(dir, x, y);
    if (deep && (!hit || hit.distance > world.deepFocus()!.distance)) return deep;
    const centred =
      Math.hypot(x - world.width / 2, y - world.height / 2) < Math.min(world.width, world.height) * 0.12;
    const surface = (body: BodyState, point: Vector3, steer: boolean): ZoomPivot => {
      const p = this.surfacePivot(body, point, steer);
      p.dir = dir;
      return p;
    };
    // Powers-of-Ten return: aim at where the zoom-out began if it is roughly where we are looking.
    const origin = centred ? this.zoomOriginInAnchor() : null;
    if (origin && this.zoomFocus) {
      const toOrigin = origin.clone().sub(cam.position);
      const centreA = cam.bodyInAnchor(world.universe, this.zoomFocus, new Vector3());
      const visible = origin.clone().sub(centreA).dot(toOrigin) < 0;
      const offAxis = toOrigin.clone().normalize().angleTo(dir);
      if (visible && (!hit || offAxis < 0.17)) return surface(this.zoomFocus, origin, true);
    }
    if (!centred) {
      this.zoomFocus = null;
      this.zoomOrigin = null;
    }
    if (hit) return surface(hit.body, hit.point, false);
    const snap = world.snapTarget(dir, 28, this.zoomFocus);
    if (snap) {
      const h = world.pick(cam.position, snap.dir);
      if (h) return surface(h.body, h.point, true);
    }
    return { kind: 'free', body: null, local: new Vector3(), dir, steer: false };
  }

  /**
   * Target pivot for the deep-sky focus when it dominates the view and lies
   * near the pointer (within its own disc, or a generous radius around it).
   */
  private deepPivot(dir: Vector3, x: number, y: number): ZoomPivot | null {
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

  /** A surface pivot, stored body-fixed so it turns with its body. */
  private surfacePivot(body: BodyState, point: Vector3, steer: boolean): ZoomPivot {
    const world = this.world;
    const cam = world.camera;
    const c = cam.bodyInAnchor(world.universe, body, new Vector3());
    const rot = cam.bodyRotationInAnchor(world.universe, body, new Matrix3()).transpose();
    const local = point.clone().sub(c).applyMatrix3(rot);
    return { kind: 'surface', body, local, dir: point.clone().sub(cam.position).normalize(), steer };
  }

  /** Anchor-frame position of a surface pivot now (it turns with its body). */
  private pivotInAnchor(p: ZoomPivot, out: Vector3): Vector3 {
    const world = this.world;
    const c = world.camera.bodyInAnchor(world.universe, p.body!, new Vector3());
    const rot = world.camera.bodyRotationInAnchor(world.universe, p.body!, _m);
    return out.copy(p.local).applyMatrix3(rot).add(c);
  }

  /** Fixes the tilt/turn pivot for a gesture (the ground under the gesture centre). */
  private lockTiltPivot(): void {
    this.tiltPivot = this.computeTiltPivot();
  }

  private computeTiltPivot(): { point: Vector3; body: BodyState } {
    const world = this.world;
    const cx = this.pinchPivot?.x ?? world.width / 2;
    const cy = this.pinchPivot?.y ?? world.height / 2;
    const hit = world.pickScreen(cx, cy);
    const body = hit?.body ?? world.nearestBody().body;
    const c = world.camera.bodyInAnchor(world.universe, body, new Vector3());
    const rot = world.camera.bodyRotationInAnchor(world.universe, body, new Matrix3()).transpose();
    const point = hit
      ? hit.point.clone().sub(c).applyMatrix3(rot)
      : world.camera.position.clone().sub(c).applyMatrix3(rot);
    return { point, body };
  }

  /** Current anchor-frame position of the remembered zoom-out origin. */
  private zoomOriginInAnchor(): Vector3 | null {
    if (!this.zoomFocus || !this.zoomOrigin) return null;
    const world = this.world;
    const c = world.camera.bodyInAnchor(world.universe, this.zoomFocus, new Vector3());
    const rot = world.camera.bodyRotationInAnchor(world.universe, this.zoomFocus, new Matrix3());
    return this.zoomOrigin.clone().applyMatrix3(rot).add(c);
  }

  /**
   * Re-aims the view so `target` sits exactly under the pointer again (the
   * per-frame horizon levelling would otherwise let it creep on long zooms).
   */
  private keepUnderPointer(target: Vector3, x: number, y: number): void {
    const world = this.world;
    const cam = world.camera;
    const t = _aim.copy(target);
    const nearest = world.nearestBody();
    const want = () => _tmp.copy(t).sub(cam.position).normalize();
    if (nearest.altitude > nearest.body.radius * 4) {
      _q.setFromUnitVectors(world.rayFromScreen(x, y, _axis), want());
      cam.quaternion.premultiply(_q).normalize();
      return;
    }
    // Near a body: level the horizon, then turn about the local vertical and
    // pitch about the level right axis (neither rolls); three rounds converge.
    this.levelHorizon();
    const up = world.upAt(nearest.body, cam.position, _upAim);
    for (let i = 0; i < 3; i++) {
      const w = want();
      let h = world.rayFromScreen(x, y, _axis);
      const yaw = signedAngleAbout(h, w, up);
      if (Math.abs(yaw) > 1e-12) cam.quaternion.premultiply(_q.setFromAxisAngle(up, yaw));
      h = world.rayFromScreen(x, y, _axis);
      const right = cam.right(_rightAim);
      const pitch = signedAngleAbout(h, w, right);
      if (Math.abs(pitch) > 1e-12) cam.quaternion.premultiply(_q.setFromAxisAngle(right, pitch));
      cam.quaternion.normalize();
    }
  }

  /** Turns the view toward `dir` by an amount that grows with the zoom step. */
  private steerToward(dir: Vector3, z: number): void {
    const cam = this.world.camera;
    const fwd = cam.forward(_v2);
    const angle = fwd.angleTo(dir);
    if (angle < 1e-6) return;
    _q.setFromUnitVectors(fwd, dir);
    // Larger corrections are made more slowly so the view never whips around.
    const t = Math.min(1, (1 - Math.exp(-z * 2.5)) * Math.min(1, 0.25 / angle + 0.3));
    cam.quaternion.premultiply(new Quaternion().slerp(_q, t)).normalize();
  }

  /** Rotates the camera around the nearest body's centre (empty-space drag). */
  orbit(yaw: number, pitch: number): void {
    const cam = this.world.camera;
    // Around the selected star / galaxy when it dominates, else the dominant body.
    const centre = this.world.deepFocus()?.centre ?? this.world.focusBody().centre;
    if (yaw !== 0) this.rotateCameraAbout(centre, cam.up(_axis), yaw);
    if (pitch !== 0) this.rotateCameraAbout(centre, cam.right(_axis), pitch);
  }

  /**
   * Heading (about local up through the pivot under the screen centre) and
   * pitch (about the camera's right axis through the same pivot).
   */
  tilt(heading: number, pitch: number): void {
    const world = this.world;
    const cam = world.camera;
    // Locked per gesture (no re-picking while tiles stream in); one-off tilts pick once.
    const tp = this.tiltPivot ?? this.computeTiltPivot();
    const body = tp.body;
    const c = cam.bodyInAnchor(world.universe, body, new Vector3());
    const pivot = tp.point
      .clone()
      .applyMatrix3(cam.bodyRotationInAnchor(world.universe, body, _m))
      .add(c);
    const up = world.upAt(body, pivot, new Vector3());
    if (heading !== 0) this.rotateCameraAbout(pivot, up, heading);
    if (pitch !== 0) {
      const pos0 = cam.position.clone();
      const q0 = cam.quaternion.clone();
      const right = cam.right(new Vector3());
      const was = this.tiltState(body, pivot, up);
      const apply = (a: number) => {
        cam.position.copy(pos0);
        cam.quaternion.copy(q0);
        this.rotateCameraAbout(pivot, right, a);
      };
      apply(pitch);
      if (!this.tiltAllowed(body, pivot, up, was)) {
        // Clamp: go as far as the limits allow (bisection on the step).
        let lo = 0;
        let hi = 1;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          apply(pitch * mid);
          if (this.tiltAllowed(body, pivot, up, was)) lo = mid;
          else hi = mid;
        }
        apply(pitch * lo);
      }
    }
  }

  /** View elevation above the horizon and tilt at the pivot (rad). */
  private tiltState(body: BodyState, pivot: Vector3, pivotUp: Vector3): { elev: number; tilt: number } {
    const world = this.world;
    const cam = world.camera;
    const camUp = world.upAt(body, cam.position, _tmp);
    const elev = Math.asin(Math.max(-1, Math.min(1, cam.forward(_v).dot(camUp))));
    const toCam = _v2.copy(cam.position).sub(pivot);
    const tilt = toCam.lengthSq() > 1 ? toCam.angleTo(pivotUp) : 0;
    return { elev, tilt };
  }

  /**
   * Tilt limits: the view stays between straight down and slightly above the
   * horizon, the tilt at the pivot within the altitude's range, the camera
   * above ground. A move back toward the allowed range is always allowed.
   */
  private tiltAllowed(
    body: BodyState,
    pivot: Vector3,
    pivotUp: Vector3,
    was: { elev: number; tilt: number },
  ): boolean {
    const world = this.world;
    const now = this.tiltState(body, pivot, pivotUp);
    const alt = world.altitudeAbove(body);
    if (alt < minAltitudeFor(body)) return false;
    if (now.elev < -Math.PI / 2 + 0.001) return false;
    // Never swing over the top (past straight down the view would turn upside down).
    if (world.camera.up(_v).dot(world.upAt(body, world.camera.position, _v2)) < -1e-6) return false;
    if (now.elev > MAX_VIEW_ELEVATION && now.elev > was.elev) return false;
    const maxTilt = maxTiltFor(alt);
    if (now.tilt > maxTilt && now.tilt > was.tilt) return false;
    return true;
  }

  // ---------------------------------------------------------------- helpers

  private setInertia(mode: DragMode, a: number, b: number, body: BodyState | null): void {
    // Smooth velocity estimate
    if (this.inertia.mode === mode) {
      this.inertia.a = this.inertia.a * 0.5 + a * 0.5;
      this.inertia.b = this.inertia.b * 0.5 + b * 0.5;
    } else {
      this.inertia = { mode, a, b, body };
    }
  }

  private radiansPerPixel(): number {
    return ((this.world.camera.fovY * Math.PI) / 180 / this.world.height) * 1.2;
  }

  private rotateCameraAbout(pivot: Vector3, axis: Vector3, angle: number): void {
    const cam = this.world.camera;
    _q.setFromAxisAngle(_v2.copy(axis).normalize(), angle);
    cam.position.sub(pivot).applyQuaternion(_q).add(pivot);
    cam.quaternion.premultiply(_q).normalize();
  }

  /** Geocentric lon/lat (rad) and radius of an anchor-frame point in a body's fixed frame. */
  private bodyLonLat(body: BodyState, p: Vector3): { lon: number; lat: number; r: number } {
    const world = this.world;
    const c = world.camera.bodyInAnchor(world.universe, body, new Vector3());
    world.camera.bodyRotationInAnchor(world.universe, body, _m);
    const local = _v.copy(p).sub(c).applyMatrix3(_mt.copy(_m).transpose());
    const r = local.length();
    return { lon: Math.atan2(local.y, local.x), lat: Math.asin(local.z / r), r };
  }

  /** Grab-drag: rotate the camera about the body so the grabbed point follows the pointer. */
  private applyGrab(x: number, y: number, movedPx: number): { dLon: number; dLat: number } | null {
    const g = this.grab!;
    const world = this.world;
    const cam = world.camera;
    const c = cam.bodyInAnchor(world.universe, g.body, new Vector3());
    const dir = world.rayFromScreen(x, y);
    // Ray vs grab sphere; if it misses, use the closest point (pointer beyond the limb).
    const oc = _v.copy(cam.position).sub(c);
    const b = oc.dot(dir);
    const cc = oc.lengthSq() - g.radius * g.radius;
    const disc = b * b - cc;
    let point: Vector3;
    if (disc >= 0) {
      const t = -b - Math.sqrt(disc);
      point = cam.position.clone().addScaledVector(dir, Math.max(t, 0));
    } else {
      const t = -b;
      point = cam.position.clone().addScaledVector(dir, t).sub(c).setLength(g.radius).add(c);
    }
    const ll = this.bodyLonLat(g.body, point);
    let dLon = g.lon - ll.lon;
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    const dLat = g.lat - ll.lat;
    // Damp near the limb where the mapping becomes unstable.
    let k = disc >= 0 ? 1 : 0.35;
    // Near the horizon a pixel spans a huge distance: cap the ground speed to
    // a few times what a pixel covers near the camera, so panning never rushes.
    const step = Math.hypot(dLon * Math.cos(g.lat), dLat);
    const alt = Math.max(world.altitudeAbove(g.body), MIN_ALTITUDE);
    const ref = Math.max(alt, Math.min(g.distance, alt * 8));
    const maxStep = (2.5 * ref * this.radiansPerPixel() * Math.max(movedPx, 1)) / g.radius;
    if (step * k > maxStep) k = maxStep / step;
    this.rotateAboutBody(g.body, dLon * k, dLat * k);
    return { dLon: dLon * k, dLat: dLat * k };
  }

  /** Moves the camera by (dLon, dLat) radians around a body, keeping its heading. */
  rotateAboutBody(body: BodyState, dLon: number, dLat: number): void {
    const world = this.world;
    const cam = world.camera;
    const c = cam.bodyInAnchor(world.universe, body, new Vector3());
    const rot = cam.bodyRotationInAnchor(world.universe, body, new Matrix3());
    const polar = _axis.copy(Z).applyMatrix3(rot).normalize();
    // Panning keeps the altitude (the ellipsoid is not a sphere).
    const alt0 = world.altitudeAbove(body);
    if (dLon !== 0) this.rotateCameraAbout(c, polar, dLon);
    if (dLat !== 0) {
      const rel = _v.copy(cam.position).sub(c);
      const east = new Vector3().crossVectors(polar, rel).normalize();
      if (east.lengthSq() < 0.5) return;
      // Don't cross the poles.
      const lat = Math.asin(Math.max(-1, Math.min(1, rel.clone().normalize().dot(polar))));
      const newLat = lat + dLat;
      if (Math.abs(newLat) > (89.5 * Math.PI) / 180) return;
      // Positive rotation about east lowers latitude.
      this.rotateCameraAbout(c, east, -dLat);
    }
    const dAlt = alt0 - world.altitudeAbove(body);
    if (Math.abs(dAlt) > 1e-6) cam.position.addScaledVector(world.upAt(body, cam.position, _v2), dAlt);
  }

  /**
   * Soft collision: never below MIN_ALTITUDE (or terrain) above the nearest
   * body. Terrain that appears as tiles refine lifts the camera smoothly.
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
      // Below the body's own surface: correct at once. Below newly known terrain: ease up.
      const lift = alt < hard ? min - alt : (min - alt) * (1 - Math.exp(-10 * dt));
      world.camera.position.addScaledVector(up, lift);
    }
  }
}
