import { Matrix3, Quaternion, Vector3 } from 'three';
import type { BodyState } from '../engine/Universe';
import { smoothstep } from '../engine/lod';
import { METERS_PER_MLY } from '../engine/units';
import type { DragButton, GestureHandler } from './InputManager';
import type { DeepFocus, NavWorld } from './NavWorld';

/** Minimum eye height above any surface (m). */
export const MIN_ALTITUDE = 1.7;
/** Outer limit of the explorable universe (≈ 60 Mly). */
export const MAX_DISTANCE = 60 * METERS_PER_MLY;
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
  private grab: { body: BodyState; radius: number; lon: number; lat: number } | null = null;
  private inertia = { mode: null as DragMode, a: 0, b: 0, body: null as BodyState | null };
  private lastDragTime = 0;
  private pinchPivot: { x: number; y: number } | null = null;
  /** Zoom pivot of the current gesture. */
  private pivot: ZoomPivot | null = null;
  private lastWheel = 0;
  private wheelStart = { x: 0, y: 0 };
  private pinching = false;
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
    this.lastDragTime = performance.now();
    if (button === 'secondary') {
      this.dragMode = 'tilt';
      this.lockTiltPivot();
      return;
    }
    const hit = this.world.pickScreen(x, y);
    if (hit) {
      const ll = this.bodyLonLat(hit.body, hit.point);
      this.grab = { body: hit.body, radius: ll.r, lon: ll.lon, lat: ll.lat };
      this.dragMode = 'grab';
    } else {
      this.dragMode = 'orbit';
    }
  }

  onDrag(button: DragButton, x: number, y: number, dx: number, dy: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    const dt = Math.max((now - this.lastDragTime) / 1000, 1 / 240);
    this.lastDragTime = now;
    if (this.dragMode === 'grab' && this.grab) {
      const d = this.applyGrab(x, y);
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
    this.pinchRate = 0;
    this.lastPinchTime = performance.now();
  }

  /**
   * Pinch: spread zooms toward the pivot locked at the start; rotation and
   * two-finger pan arrive only once they pass the recogniser's dead zones.
   */
  onPinch(_cx: number, _cy: number, scale: number, rotation: number, _dx: number, dy: number): void {
    if (!this.enabled) return;
    const now = performance.now();
    const dt = Math.max((now - this.lastPinchTime) / 1000, 1 / 240);
    this.lastPinchTime = now;
    if (scale > 0 && scale !== 1) {
      const z = Math.log(scale) * 1.6;
      if (Math.sign(z) !== Math.sign(this.pendingZoom) && this.pendingZoom !== 0) this.pendingZoom = 0;
      if (z < 0) this.pivot = null; // zoom-out is radial
      this.pendingZoom = Math.max(-4, Math.min(4, this.pendingZoom + z));
      this.pinchRate = this.pinchRate * 0.6 + (z / dt) * 0.4;
    }
    if (rotation !== 0 || dy !== 0) this.tilt(rotation, -dy * 0.004);
  }

  onPinchEnd(): void {
    this.pinchPivot = null;
    this.pinching = false;
    // Release inertia: carry on briefly at the last pinch speed.
    if (performance.now() - this.lastPinchTime < 80) {
      this.pendingZoom = Math.max(-1, Math.min(1, this.pendingZoom + this.pinchRate * 0.12));
    }
    this.tiltPivot = null;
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
      const target = this.pivotInAnchor(p, _v3);
      const toP = target.sub(cam.position);
      const dist = toP.length();
      if (dist <= 0) return;
      const dir = toP.divideScalar(dist);
      if (p.steer) this.steerToward(dir, z);
      const minDist = minAltitudeFor(p.body) * 1.5;
      const next = Math.max(dist * Math.exp(-z), Math.min(minDist, dist));
      cam.position.addScaledVector(dir, dist - next);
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
    // Zoom out: radial rise from the zoom-focus (or dominant) body's centre.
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
    // Relax the view toward the body as we climb (none below ~2 km).
    const w = smoothstep(Math.log(2e3), Math.log(4e5), Math.log(newAlt));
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
      const c = cam.bodyInAnchor(world.universe, body, new Vector3());
      const rot = cam.bodyRotationInAnchor(world.universe, body, new Matrix3()).transpose();
      return { kind: 'surface', body, local: point.clone().sub(c).applyMatrix3(rot), dir, steer };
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
      const before = { pos: cam.position.clone(), q: cam.quaternion.clone() };
      this.rotateCameraAbout(pivot, cam.right(_axis), pitch);
      // Constrain: view between straight down and slightly above the horizon, camera above ground.
      const camUp = world.upAt(body, cam.position, new Vector3());
      const elev = Math.asin(Math.max(-1, Math.min(1, cam.forward(_v).dot(camUp))));
      const altOk = world.altitudeAbove(body) > minAltitudeFor(body);
      if (elev > 0.35 || elev < -Math.PI / 2 + 0.001 || !altOk) {
        cam.position.copy(before.pos);
        cam.quaternion.copy(before.q);
      }
    }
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
  private applyGrab(x: number, y: number): { dLon: number; dLat: number } | null {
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
    const limb = disc >= 0 ? 1 : 0.35;
    this.rotateAboutBody(g.body, dLon * limb, dLat * limb);
    return { dLon: dLon * limb, dLat: dLat * limb };
  }

  /** Moves the camera by (dLon, dLat) radians around a body, keeping its heading. */
  rotateAboutBody(body: BodyState, dLon: number, dLat: number): void {
    const world = this.world;
    const cam = world.camera;
    const c = cam.bodyInAnchor(world.universe, body, new Vector3());
    const rot = cam.bodyRotationInAnchor(world.universe, body, new Matrix3());
    const polar = _axis.copy(Z).applyMatrix3(rot).normalize();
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
