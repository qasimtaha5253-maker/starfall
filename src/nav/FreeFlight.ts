import { Quaternion, Vector3 } from 'three';
import type { DragButton, GestureHandler } from './InputManager';
import type { PinchUpdate } from './pinchGesture';
import type { NavWorld } from './NavWorld';
import { MAX_DISTANCE, minAltitudeFor, type OrbitController } from './OrbitController';

const LOOK_SENSITIVITY = 0.0022; // rad per pixel (pointer lock)
const TOUCH_LOOK = 0.0045;
const RESPONSE = 6; // 1/s velocity smoothing
/** A frame may close at most this share of the gap to the nearest surface. */
const MAX_APPROACH_PER_FRAME = 0.35;
const _up = new Vector3();
const _right = new Vector3();
const _fwd = new Vector3();
const _q = new Quaternion();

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
  private readonly velocity = new Vector3(); // camera-local, m/s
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

  /**
   * Mouse movement while pointer-locked, or a touch drag. Near a body the view
   * turns about the local vertical and pitches about a level axis, so looking
   * around never rolls the horizon; in deep space it turns freely.
   */
  look(dx: number, dy: number, sensitivity = LOOK_SENSITIVITY): void {
    if (!this.enabled) return;
    const world = this.world;
    const cam = world.camera;
    const nearest = world.nearestBody();
    if (nearest.altitude < nearest.body.radius * 4) {
      const up = world.upAt(nearest.body, cam.position, _up);
      _q.setFromAxisAngle(up, -dx * sensitivity);
      cam.quaternion.premultiply(_q);
      const fwd = cam.forward(_fwd);
      const right = _right.crossVectors(fwd, up);
      if (right.lengthSq() > 1e-8) {
        right.normalize();
        // Pitch, stopping just short of straight up / down.
        const elev = Math.asin(Math.max(-1, Math.min(1, fwd.dot(up))));
        const limit = Math.PI / 2 - 0.02;
        const next = Math.max(-limit, Math.min(limit, elev - dy * sensitivity));
        _q.setFromAxisAngle(right, next - elev);
        cam.quaternion.premultiply(_q);
      }
      cam.quaternion.normalize();
      return;
    }
    const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -dx * sensitivity);
    const pitch = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -dy * sensitivity);
    cam.quaternion.multiply(yaw).multiply(pitch).normalize();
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
    if (Math.abs(this.yawRate) > 1e-4)
      cam.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.yawRate * dt));
    if (Math.abs(this.pitchRate) > 1e-4)
      cam.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), this.pitchRate * dt));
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
