import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import type { BodyState } from '../engine/Universe';
import type { UniverseCamera } from '../engine/camera';
import { enuToEcefMatrix } from '../engine/frames';
import { flightDuration, smootherstep, vanWijkPath, type VanWijkPath } from './flightPath';
import type { NavWorld } from './NavWorld';
import type { Target } from './targets';

/** A point/direction stored relative to a body, optionally co-rotating with it. */
interface Attached {
  body: BodyState;
  rotating: boolean;
  /** Offset from the body centre (body-fixed if rotating, else ecliptic), metres. */
  offset: Vector3;
}

interface Flight {
  target: Target;
  path: VanWijkPath;
  duration: number;
  /** Fade instead of travelling. */
  fade: boolean;
  elapsed: number;
  start: Attached;
  /** Start view orientation (ecliptic, or body-fixed if start is rotating). */
  q0: Quaternion;
  /** End orientation as a function of time (ecliptic). */
  endOrientation: () => Quaternion;
  onArrive?: () => void;
}

/** Length of the fade that replaces a flight with reduced motion (s). */
const FADE_DURATION = 0.9;

const _p = new Vector3();
const _c0 = new Vector3();
const _c1 = new Vector3();
const _fwd = new Vector3();
const _m = new Matrix3();
const _m4 = new Matrix4();
const Y = new Vector3(0, 1, 0);

function lookQuaternion(dir: Vector3, up: Vector3, out = new Quaternion()): Quaternion {
  const z = dir.clone().normalize().negate();
  let x = up.clone().cross(z);
  if (x.lengthSq() < 1e-10) x = new Vector3(1, 0, 0).cross(z);
  if (x.lengthSq() < 1e-10) x = new Vector3(0, 1, 0).cross(z);
  x.normalize();
  const y = z.clone().cross(x);
  return out.setFromRotationMatrix(_m4.makeBasis(x, y, z));
}

/**
 * Cinematic fly-to along a van Wijk & Nuij zoom-and-pan path computed in
 * heliocentric float64. The start is attached to the body we leave and the end
 * to the target (both keep moving/rotating during the flight); positions near
 * the end are computed relative to the destination so arrival is precise.
 */
export class FlyTo {
  private flight: Flight | null = null;
  /** Fade out here and in again there, instead of travelling. */
  reducedMotion = false;

  constructor(
    private readonly world: NavWorld,
    private readonly camera: UniverseCamera,
  ) {}

  get active(): boolean {
    return this.flight !== null;
  }

  get target(): Target | null {
    return this.flight?.target ?? null;
  }

  /** 0..1 progress of the current flight. */
  get progress(): number {
    return this.flight ? Math.min(1, this.flight.elapsed / this.flight.duration) : 0;
  }

  /** How dark the view is during a fade: 0 = clear, 1 = black (half-way, when the view jumps). */
  get veil(): number {
    const f = this.flight;
    if (!f?.fade) return 0;
    return smootherstep(1 - Math.abs(2 * this.progress - 1));
  }

  cancel(): void {
    this.flight = null;
  }

  start(target: Target, opts: { duration?: number; onArrive?: () => void } = {}): void {
    const world = this.world;
    const cam = this.camera;
    const u = world.universe;
    cam.updateDerived(u);
    const P0 = cam.helio.clone();
    const q0e = cam.quatEcl.clone();
    const fwd0 = new Vector3(0, 0, -1).applyQuaternion(q0e);

    // Start focus: what the camera is looking at (or a point at the scale distance).
    const hit = world.pickScreen(world.width / 2, world.height / 2);
    const nearest = world.nearestBody();
    const w0 = Math.max(hit ? hit.distance : Math.max(nearest.altitude, 10), 2);
    const c0 = P0.clone().addScaledVector(fwd0, w0);

    // Attach the start to the anchor body (co-rotating if Earth-fixed).
    const startBody = u.get(cam.anchor.body);
    const rotating = cam.anchor.rotating;
    const start: Attached = { body: startBody, rotating, offset: c0.clone().sub(startBody.position) };
    let q0 = q0e.clone();
    if (rotating) {
      start.offset.applyMatrix3(startBody.inverseRotation);
      q0 = startBody.quaternion.clone().invert().multiply(q0e);
    }

    // End pose
    const c1 = target.position(new Vector3());
    const w1 = Math.max(target.viewDistance, 2);
    let endOrientation: () => Quaternion;
    if (target.place) {
      const pl = target.place;
      const enu = enuToEcefMatrix(pl.lat, pl.lon).elements;
      const east = new Vector3(enu[0], enu[1], enu[2]);
      const north = new Vector3(enu[3], enu[4], enu[5]);
      const upL = new Vector3(enu[6], enu[7], enu[8]);
      const h = ((pl.heading ?? 0) * Math.PI) / 180;
      const p = ((pl.pitch ?? -35) * Math.PI) / 180;
      const horiz = north.clone().multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h));
      const dirB = horiz.clone().multiplyScalar(Math.cos(p)).addScaledVector(upL, Math.sin(p));
      const qB = lookQuaternion(dirB, Math.abs(pl.pitch ?? -35) > 89 ? horiz : upL);
      const earth = u.get('earth');
      endOrientation = () => earth.quaternion.clone().multiply(qB);
    } else {
      const approach = c1.clone().sub(P0).normalize();
      let dir = approach.clone();
      let up = new Vector3(0, 0, 1);
      if (target.arrivalDirection) {
        dir = target.arrivalDirection.clone().normalize();
        if (Math.abs(dir.z) > 0.95) up = new Vector3(1, 0, 0);
      } else if (target.kind === 'body' && target.anchorBody !== 'sun') {
        // Arrive on the sunlit side: look along Sun → target, blended with the approach.
        const sunToTarget = c1.clone().sub(u.get('sun').position).normalize();
        dir = approach.multiplyScalar(0.45).addScaledVector(sunToTarget, 0.55).normalize();
        if (Math.abs(dir.z) > 0.95) up = new Vector3(1, 0, 0);
      } else if (target.discNormal) {
        // Galaxies: oblique view of the disc.
        const n = target.discNormal.clone();
        if (n.dot(approach) > 0) n.negate();
        dir = n.multiplyScalar(-0.75).addScaledVector(approach, 0.35).normalize();
        up = target.discNormal.clone();
        if (Math.abs(up.dot(dir)) > 0.98) up = Y.clone();
      }
      const qEnd = lookQuaternion(dir, up);
      endOrientation = () => qEnd;
    }

    const path = vanWijkPath(c1.distanceTo(c0), w0, w1);
    const fade = this.reducedMotion;
    const duration = fade ? FADE_DURATION : (opts.duration ?? flightDuration(path.S));
    this.flight = {
      target,
      path,
      duration,
      fade,
      elapsed: 0,
      start,
      q0,
      endOrientation,
      onArrive: opts.onArrive,
    };
  }

  /** Advances the flight and writes the camera pose. Returns false when idle. */
  update(dt: number): boolean {
    const f = this.flight;
    if (!f) return false;
    f.elapsed += dt;
    const t = Math.min(1, f.elapsed / f.duration);
    const tau = f.fade ? (t < 0.5 ? 0 : 1) : t;
    const s = f.path.S * smootherstep(tau);
    const u = this.world.universe;

    // Current endpoints (both move with their bodies)
    this.attachedToEcl(f.start, _c0);
    f.target.position(_c1);
    const w = f.path.w(s);

    // Orientation: turn toward the destination slightly ahead of the travel.
    const qStart = f.start.rotating ? f.start.body.quaternion.clone().multiply(f.q0) : f.q0;
    const rotT = smootherstep(Math.min(1, tau * 1.35));
    const q = qStart.clone().slerp(f.endOrientation(), rotT).normalize();
    _fwd.set(0, 0, -1).applyQuaternion(q);

    // Centre on the c0→c1 line, computed relative to the nearer endpoint for precision.
    const frac = f.path.u1 > 0 ? f.path.u(s) / f.path.u1 : 1;
    if (frac < 0.5) {
      _p.copy(_c1)
        .sub(_c0)
        .multiplyScalar(f.path.u1 > 0 ? f.path.u(s) / f.path.u1 : 0)
        .add(_c0);
    } else {
      const rem = f.path.u1 > 0 ? f.path.remaining(s) / f.path.u1 : 0;
      _p.copy(_c0).sub(_c1).multiplyScalar(rem).add(_c1);
    }
    _p.addScaledVector(_fwd, -w);
    this.camera.setHelioPose(u, _p, q);

    if (t >= 1) {
      const done = f.onArrive;
      this.flight = null;
      done?.();
    }
    return true;
  }

  private attachedToEcl(a: Attached, out: Vector3): Vector3 {
    out.copy(a.offset);
    if (a.rotating) out.applyMatrix3(_m.copy(a.body.rotation));
    return out.add(a.body.position);
  }
}
