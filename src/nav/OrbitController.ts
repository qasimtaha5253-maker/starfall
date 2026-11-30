import { Matrix3, Quaternion, Vector3 } from 'three';
import type { BodyState } from '../engine/Universe';
import { smoothstep } from '../engine/lod';
import { METERS_PER_MLY } from '../engine/units';
import type { DragButton, GestureHandler } from './InputManager';
import type { NavWorld } from './NavWorld';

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
const ZOOM_RESPONSE = 9; // 1/s – how quickly queued zoom is applied

type DragMode = 'grab' | 'orbit' | 'tilt' | null;

const _v = new Vector3();
const _v2 = new Vector3();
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

  constructor(private readonly world: NavWorld) {}

  /** Stops all queued motion (used when another controller takes over). */
  stop(): void {
    this.zoomFocus = null;
    this.pendingZoom = 0;
    this.inertia.mode = null;
    this.dragMode = null;
    this.grab = null;
  }

  // ------------------------------------------------------------------ input

  onZoom(amount: number, x: number, y: number): void {
    if (!this.enabled) return;
    // Changing direction cancels the queued remainder (feels more direct).
    if (Math.sign(amount) !== Math.sign(this.pendingZoom)) this.pendingZoom = 0;
    this.pendingZoom = Math.max(-6, Math.min(6, this.pendingZoom + amount));
    this.zoomAt = { x, y };
  }

  onDragStart(button: DragButton, x: number, y: number): void {
    if (!this.enabled) return;
    this.inertia.mode = null;
    this.zoomFocus = null;
    this.lastDragTime = performance.now();
    if (button === 'secondary') {
      this.dragMode = 'tilt';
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
  }

  onPinchStart(cx: number, cy: number): void {
    this.inertia.mode = null;
    this.zoomFocus = null;
    this.pinchPivot = { x: cx, y: cy };
  }

  onPinch(cx: number, cy: number, scale: number, rotation: number, _dx: number, dy: number): void {
    if (!this.enabled) return;
    if (scale > 0 && scale !== 1) this.applyZoom(Math.log(scale) * 1.6, cx, cy);
    if (Math.abs(rotation) > 1e-4 || Math.abs(dy) > 0.5) this.tilt(rotation, -dy * 0.004);
    this.pinchPivot = { x: cx, y: cy };
  }

  onPinchEnd(): void {
    this.pinchPivot = null;
  }

  onTap(x: number, y: number): void {
    this.tapHandler?.(x, y);
  }

  onDoubleTap(x: number, y: number): void {
    this.doubleTapHandler?.(x, y);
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

    // Queued zoom (eased)
    if (Math.abs(this.pendingZoom) > 1e-5) {
      const take = this.pendingZoom * (1 - Math.exp(-ZOOM_RESPONSE * dt));
      this.pendingZoom -= take;
      this.applyZoom(take, this.zoomAt.x, this.zoomAt.y);
    } else {
      this.pendingZoom = 0;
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
      if (Math.abs(a) + Math.abs(b) < 1e-4) this.inertia.mode = null;
    }
    this.enforceMinAltitude();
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
      let dir = world.rayFromScreen(x, y);
      let hit = world.pick(cam.position, dir);
      // Returning from a long zoom-out with the pointer near the centre: aim at
      // the exact spot we left (it has moved with the body's rotation).
      const centred =
        Math.hypot(x - world.width / 2, y - world.height / 2) < Math.min(world.width, world.height) * 0.12;
      const origin = centred ? this.zoomOriginInAnchor() : null;
      if (origin) {
        const toOrigin = origin.sub(cam.position);
        const dist = toOrigin.length();
        // Visible when the origin's outward normal faces the camera (near hemisphere).
        const centreA = cam.bodyInAnchor(world.universe, this.zoomFocus!, new Vector3());
        const visible = origin.clone().add(cam.position).sub(centreA).dot(toOrigin) < 0;
        if (visible && dist > 0) {
          dir = toOrigin.divideScalar(dist);
          hit = world.pick(cam.position, dir);
          this.steerToward(dir, z);
        }
      } else if (!centred) {
        this.zoomFocus = null;
        this.zoomOrigin = null;
      }
      if (!hit) {
        const snap = world.snapTarget(dir, 28, this.zoomFocus);
        if (snap) {
          // Steer gently toward the snapped body so the view converges on it.
          dir = snap.dir;
          hit = world.pick(cam.position, dir);
          if (cam.forward(_v2).angleTo(dir) < 0.05) this.steerToward(dir, z);
        }
      }
      if (hit) {
        const minDist = minAltitudeFor(hit.body) * 1.5;
        const target = Math.max(hit.distance * Math.exp(-z), Math.min(minDist, hit.distance));
        cam.position.addScaledVector(dir, hit.distance - target);
      } else {
        const s = Math.max(Math.min(nearest.altitude, focus.altitude), MIN_ALTITUDE);
        cam.position.addScaledVector(dir, s * (1 - Math.exp(-z)));
      }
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
    const centre = this.world.focusBody().centre;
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
    const cx = this.pinchPivot?.x ?? world.width / 2;
    const cy = this.pinchPivot?.y ?? world.height / 2;
    const hit = world.pickScreen(cx, cy);
    const nearest = world.nearestBody();
    const body = hit?.body ?? nearest.body;
    const pivot = hit ? hit.point : cam.position.clone();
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

  /** Soft collision: never below MIN_ALTITUDE (or terrain) above the nearest body. */
  enforceMinAltitude(): void {
    const world = this.world;
    const nearest = world.nearestBody();
    let min = minAltitudeFor(nearest.body);
    if (nearest.body.id === 'earth' && world.terrainHeight !== null) min = world.terrainHeight + MIN_ALTITUDE;
    const alt = world.altitudeAbove(nearest.body);
    if (alt < min) {
      const up = world.upAt(nearest.body, world.camera.position, new Vector3());
      world.camera.position.addScaledVector(up, min - alt);
    }
  }
}
