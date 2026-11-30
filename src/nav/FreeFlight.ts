import { Quaternion, Vector3 } from 'three';
import type { DragButton, GestureHandler } from './InputManager';
import type { NavWorld } from './NavWorld';
import type { OrbitController } from './OrbitController';

const LOOK_SENSITIVITY = 0.0022; // rad per pixel (pointer lock)
const TOUCH_LOOK = 0.0045;
const RESPONSE = 6; // 1/s velocity smoothing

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

  /** Mouse movement while pointer-locked. */
  look(dx: number, dy: number, sensitivity = LOOK_SENSITIVITY): void {
    if (!this.enabled) return;
    const cam = this.world.camera;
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

  onPinch(_cx: number, _cy: number, scale: number): void {
    if (scale > 0) this.setThrottle(this.throttle + Math.log(scale) * 0.4);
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
    const scale = Math.max(this.world.nearestBody().altitude, 2);
    const target = dir.multiplyScalar(scale * this.rate * boost);
    const k = 1 - Math.exp(-RESPONSE * dt);
    this.velocity.lerp(target, k);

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

    // Move (camera-local → anchor axes), then soft collision.
    const step = this.velocity.clone().applyQuaternion(cam.quaternion).multiplyScalar(dt);
    cam.position.add(step);
    this.orbit.enforceMinAltitude();
    this.speed = this.velocity.length();
  }
}
