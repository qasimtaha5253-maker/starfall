import { Quaternion, Vector3 } from 'three';
import { smoothstep } from '../engine/lod';
import { VIEW_BOOST, dopplerSeen } from '../engine/relativity';
import type { DragButton, GestureHandler } from './InputManager';
import type { PinchUpdate } from './pinchGesture';
import type { NavWorld } from './NavWorld';
import { MAX_DISTANCE, minAltitudeFor, type OrbitController } from './OrbitController';

const LOOK_SENSITIVITY = 0.0022; // rad per pixel (pointer lock)
const TOUCH_LOOK = 0.0045;
const RESPONSE = 6; // 1/s velocity smoothing
/** The horizon is kept level below this altitude, and left alone above the second (body radii). */
const LEVEL_BELOW = 0.05;
const LEVEL_FADE = 0.3;
const MAX_ELEVATION = Math.PI / 2 - 0.02;
/** A frame may close at most this share of the gap to the nearest surface. */
const MAX_APPROACH_PER_FRAME = 0.35;
const _up = new Vector3();
const _fwd = new Vector3();
const _v = new Vector3();
const _q = new Quaternion();
const _ahead = new Vector3(0, 0, -1);

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Six-degree-of-freedom "spaceship" controller. Speed scales with the
 * distance to the nearest surface (SpaceEngine-style), so the same throttle
 * crawls along a street or crosses the Local Group in seconds.
 *
 * Desktop: WASD move, Q/E roll, Space/C (or Ctrl) up/down, Shift boost,
 * mouse-look with pointer lock, wheel adjusts throttle.
 * Mobile: on-screen joystick + drag-to-look + throttle slider (see UI).
 */
export class FreeFlight implements GestureHandler {
  enabled = false;
  /** 0..1 throttle; maps logarithmically to "altitudes per second". */
  throttle = 0.5;
  /** Virtual joystick (x: strafe, y: forward) from the mobile UI, −1..1. */
  readonly stick = { x: 0, y: 0 };
  /** Vertical thrust from the mobile UI, −1..1. */
  lift = 0;
  readonly velocity = new Vector3(); // camera-local, m/s
  private yawRate = 0;
  private pitchRate = 0;
  /** Current speed (m/s) for the HUD. */
  speed = 0;
  onThrottleChange: ((t: number) => void) | null = null;

  constructor(
    private readonly world: NavWorld,
    private readonly orbit: OrbitController,
  ) {}

  /** Altitudes per second at the current throttle (0.02 … 20). */
  get rate(): number {
    return 0.02 * Math.pow(1000, this.throttle);
  }

  setThrottle(t: number): void {
    this.throttle = Math.min(1, Math.max(0, t));
    this.onThrottleChange?.(this.throttle);
  }

  stop(): void {
    this.velocity.set(0, 0, 0);
    this.yawRate = 0;
    this.pitchRate = 0;
    this.stick.x = this.stick.y = this.lift = 0;
  }

  /** Mouse movement while pointer-locked, or a touch drag (pixels). */
  look(dx: number, dy: number, sensitivity = LOOK_SENSITIVITY): void {
    if (!this.enabled) return;
    this.turn(-dx * sensitivity, -dy * sensitivity);
  }

  /**
   * Turns the ship about its own axes, so the view always goes the way the
   * mouse does, however it is tilted. Low over a body the horizon is then
   * levelled again, by no more than the turn itself can hide; from space there
   * is no "level" and the view turns freely.
   *
   * @param yaw to the left, `pitch` up: radians as they look on screen
   */
  private turn(yaw: number, pitch: number): void {
    const world = this.world;
    const cam = world.camera;
    // Near light speed the sky ahead is squeezed together by this factor, and
    // so is any turn: without it the view would hardly follow the mouse.
    const squeeze = Math.min(8, Math.max(0.12, dopplerSeen(_ahead, VIEW_BOOST.value)));
    yaw *= squeeze;
    pitch *= squeeze;

    const nearest = world.nearestBody();
    const level = 1 - smoothstep(LEVEL_BELOW, LEVEL_FADE, nearest.altitude / nearest.body.radius);
    const up = world.upAt(nearest.body, cam.position, _up);
    if (level > 0.5) {
      // Stop just short of straight up / down instead of tipping over backwards.
      const elev = Math.asin(clamp(cam.forward(_fwd).dot(up), -1, 1));
      const upright = _v.set(0, 1, 0).applyQuaternion(cam.quaternion).dot(up) >= 0;
      if (upright)
        pitch = clamp(pitch, Math.min(0, -MAX_ELEVATION - elev), Math.max(0, MAX_ELEVATION - elev));
    }
    cam.quaternion.multiply(_q.setFromAxisAngle(_v.set(0, 1, 0), yaw));
    cam.quaternion.multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), pitch));

    if (level > 0) {
      // Local up in view axes: level when it has no sideways part.
      const u = _v.copy(up).applyQuaternion(_q.copy(cam.quaternion).invert());
      const flat = Math.hypot(u.x, u.y); // 0 looking straight up / down, where nothing is level
      const roll = Math.atan2(-u.x, u.y);
      const max = 2 * level * smoothstep(0.1, 0.4, flat) * (Math.abs(yaw) + Math.abs(pitch));
      cam.quaternion.multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), clamp(roll, -max, max)));
    }
    cam.quaternion.normalize();
  }

  // Gesture handler (touch / mouse without pointer lock)
  onDrag(_b: DragButton, _x: number, _y: number, dx: number, dy: number): void {
    this.look(dx, dy, TOUCH_LOOK);
  }

  onZoom(amount: number): void {
    this.setThrottle(this.throttle + amount * 0.08);
  }

  onPinch(u: PinchUpdate): void {
    if (u.mode === 'zoom' && u.scale > 0) this.setThrottle(this.throttle + Math.log(u.scale) * 0.4);
  }

  update(dt: number, keys: ReadonlySet<string>): void {
    if (!this.enabled) return;
    const cam = this.world.camera;
    // Input → desired local velocity direction
    const dir = new Vector3(
      (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + this.stick.x,
      (keys.has('Space') ? 1 : 0) - (keys.has('KeyC') || keys.has('ControlLeft') ? 1 : 0) + this.lift,
      (keys.has('KeyS') ? 1 : 0) - (keys.has('KeyW') ? 1 : 0) - this.stick.y,
    );
    if (dir.lengthSq() > 1) dir.normalize();
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 10 : 1;
    const nearest = this.world.nearestBody();
    const scale = Math.max(nearest.altitude, 2);
    const maxSpeed = scale * this.rate * boost;
    const target = dir.multiplyScalar(maxSpeed);
    const k = 1 - Math.exp(-RESPONSE * dt);
    this.velocity.lerp(target, k);
    // The speed limit follows the altitude at once (smoothing only eases
    // acceleration), so diving at a planet slows down instead of overshooting.
    if (this.velocity.length() > maxSpeed) this.velocity.setLength(maxSpeed);

    // Roll (Q/E) and keyboard look (arrows)
    const roll = (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
    if (roll)
      cam.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll * 1.2 * dt));
    this.yawRate +=
      (((keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0)) * 1.3 - this.yawRate) * k;
    this.pitchRate +=
      (((keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0)) * 1.0 - this.pitchRate) * k;
    if (Math.abs(this.yawRate) > 1e-4 || Math.abs(this.pitchRate) > 1e-4)
      this.turn(this.yawRate * dt, this.pitchRate * dt);
    cam.quaternion.normalize();

    // Move (camera-local → anchor axes). Never close more than a share of the
    // gap to the surface in one frame (no tunnelling through a planet on a
    // slow frame), then soft collision.
    const step = this.velocity.clone().applyQuaternion(cam.quaternion).multiplyScalar(dt);
    const up = this.world.upAt(nearest.body, cam.position, _up);
    const down = -step.dot(up);
    const floor = minAltitudeFor(nearest.body);
    const gap = Math.max(nearest.altitude - floor, 0);
    if (down > gap * MAX_APPROACH_PER_FRAME) {
      step.addScaledVector(up, down - gap * MAX_APPROACH_PER_FRAME);
      // Bleed off the speed toward the surface too.
      const localUp = up.clone().applyQuaternion(cam.quaternion.clone().invert());
      const vDown = -this.velocity.dot(localUp);
      if (vDown > 0) this.velocity.addScaledVector(localUp, vDown * 0.5);
    }
    cam.position.add(step);
    this.orbit.enforceMinAltitude();
    // The edge of the explorable universe.
    const out = this.world.nearestBody();
    if (out.altitude > MAX_DISTANCE) {
      const fromC = cam.position.clone().sub(out.centre);
      cam.position.copy(out.centre).addScaledVector(fromC.normalize(), MAX_DISTANCE + out.body.radius);
      this.velocity.set(0, 0, 0);
    }
    this.speed = this.velocity.length();
  }
}
