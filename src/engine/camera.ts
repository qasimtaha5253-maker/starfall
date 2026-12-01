import { Matrix3, Quaternion, Vector3 } from 'three';
import type { BodyId } from '../data/bodies';
import type { BodyState, Universe } from './Universe';
import { ECL_TO_GAL, SUN_GALACTIC_LY, quaternionFromMatrix3 } from './frames';
import { METERS_PER_LY, METERS_PER_MLY } from './units';

/**
 * The body the camera is attached to. A rotating anchor co-rotates with the
 * body (Earth-fixed near the ground), an inertial anchor only translates with it.
 */
export interface Anchor {
  body: BodyId;
  rotating: boolean;
}

/** Anchoring zones in multiples of equatorial radius. */
const INERTIAL_ZONE: Partial<Record<BodyId, number>> = {
  earth: 100, // includes the Moon's orbit
  jupiter: 100,
  saturn: 100,
  uranus: 100,
  neptune: 100,
  mars: 20,
  pluto: 40,
};
const DEFAULT_PLANET_ZONE = 30;
const MOON_ZONE = 20;
/** Earth-fixed (co-rotating) zone: below ≈3 200 km altitude. */
const EARTH_ROTATING_ZONE = 1.5;
const HYSTERESIS = 0.05;
/** Default start distance from Earth's centre (≈ 4 Earth radii). */
const WGS84_DEFAULT_DISTANCE = 26_000_000;

const IDENTITY = new Matrix3();
const _m = new Matrix3();
const _q = new Quaternion();
const _v = new Vector3();
const _mInv = new Matrix3();
const _t = new Vector3();
const _rel = new Vector3();

/**
 * Canonical float64 camera. Position/orientation are stored relative to the
 * anchor body, in the anchor's axes, in metres. Everything layers need
 * (heliocentric, ECEF, galactic, extragalactic positions + orientations) is
 * derived once per frame by {@link UniverseCamera.updateDerived}.
 */
export class UniverseCamera {
  anchor: Anchor = { body: 'earth', rotating: true };
  /** Metres, anchor axes, relative to the anchor body's centre. */
  readonly position = new Vector3(WGS84_DEFAULT_DISTANCE, 0, 0);
  /** Camera → anchor axes. Camera looks down its local −Z with +Y up (three.js convention). */
  readonly quaternion = new Quaternion();
  /** Vertical field of view, degrees. */
  fovY = 50;

  // ---- derived (read-only for consumers) ----
  /** Heliocentric J2000-ecliptic position, metres. */
  readonly helio = new Vector3();
  readonly quatEcl = new Quaternion();
  /** Earth-fixed position, metres. */
  readonly ecef = new Vector3();
  readonly quatEcef = new Quaternion();
  /** Galactocentric galactic position, light-years. */
  readonly galactic = new Vector3();
  /** Galactocentric galactic position, mega-light-years. */
  readonly extragalactic = new Vector3();
  readonly quatGal = new Quaternion();
  private readonly anchorRot = new Matrix3();
  private readonly anchorOrigin = new Vector3();

  /** Rotation anchor axes → ecliptic. */
  /** Heliocentric ecliptic point (m) → the current anchor frame (call after updateDerived). */
  helioToAnchor(p: Vector3, out = new Vector3()): Vector3 {
    return out.copy(p).sub(this.anchorOrigin).applyMatrix3(_mInv.copy(this.anchorRot).transpose());
  }

  anchorRotation(universe: Universe, anchor: Anchor = this.anchor, out = new Matrix3()): Matrix3 {
    return out.copy(anchor.rotating ? universe.get(anchor.body).rotation : IDENTITY);
  }

  /** Recomputes every derived frame position/orientation. Call after the universe updated. */
  updateDerived(universe: Universe): void {
    const body = universe.get(this.anchor.body);
    this.anchorRotation(universe, this.anchor, this.anchorRot);
    this.anchorOrigin.copy(body.position);
    quaternionFromMatrix3(this.anchorRot, _q);
    this.quatEcl.copy(_q).multiply(this.quaternion);

    // heliocentric
    _v.copy(this.position).applyMatrix3(this.anchorRot);
    this.helio.copy(this.anchorOrigin).add(_v);

    // ECEF (exact when anchored to rotating Earth)
    const earth = universe.get('earth');
    if (this.anchor.body === 'earth' && this.anchor.rotating) {
      this.ecef.copy(this.position);
      this.quatEcef.copy(this.quaternion);
    } else {
      this.relativeTo(universe, earth, this.ecef).applyMatrix3(earth.inverseRotation);
      this.quatEcef.copy(earth.quaternion).invert().multiply(this.quatEcl);
    }

    // galactic / extragalactic
    this.galactic.copy(this.helio).applyMatrix3(ECL_TO_GAL).divideScalar(METERS_PER_LY).add(SUN_GALACTIC_LY);
    this.extragalactic.copy(this.galactic).multiplyScalar(METERS_PER_LY / METERS_PER_MLY);
    quaternionFromMatrix3(ECL_TO_GAL, _q);
    this.quatGal.copy(_q).multiply(this.quatEcl);
  }

  /**
   * Camera position minus a body's centre, ecliptic axes, metres. Precise
   * (no large-number cancellation) when the body is the anchor.
   */
  relativeTo(universe: Universe, body: BodyState, out = new Vector3()): Vector3 {
    this.anchorRotation(universe, this.anchor, _m);
    out.copy(this.position).applyMatrix3(_m);
    if (body.id !== this.anchor.body)
      out.add(_t.copy(universe.get(this.anchor.body).position).sub(body.position));
    return out;
  }

  /** Body centre expressed in the anchor frame (anchor axes, relative to anchor origin), metres. */
  bodyInAnchor(universe: Universe, body: BodyState, out = new Vector3()): Vector3 {
    if (body.id === this.anchor.body) return out.set(0, 0, 0);
    this.anchorRotation(universe, this.anchor, _m).transpose();
    return out.copy(body.position).sub(universe.get(this.anchor.body).position).applyMatrix3(_m);
  }

  /** Rotation body-fixed → anchor axes. */
  bodyRotationInAnchor(universe: Universe, body: BodyState, out = new Matrix3()): Matrix3 {
    this.anchorRotation(universe, this.anchor, out).transpose();
    return out.multiply(body.rotation);
  }

  /** Re-expresses the camera in a new anchor without changing its absolute pose. */
  setAnchor(universe: Universe, anchor: Anchor): void {
    if (anchor.body === this.anchor.body && anchor.rotating === this.anchor.rotating) return;
    const oldRot = this.anchorRotation(universe, this.anchor, new Matrix3());
    const newRot = this.anchorRotation(universe, anchor, new Matrix3());
    // position: relative to new body, in ecliptic axes, then into new axes
    const rel = _v.copy(this.position).applyMatrix3(oldRot);
    if (anchor.body !== this.anchor.body)
      rel.add(universe.get(this.anchor.body).position).sub(universe.get(anchor.body).position);
    const newRotInv = newRot.clone().transpose();
    this.position.copy(rel.applyMatrix3(newRotInv));
    // orientation
    const qOld = quaternionFromMatrix3(oldRot);
    const qNewInv = quaternionFromMatrix3(newRotInv);
    this.quaternion.premultiply(qOld).premultiply(qNewInv).normalize();
    this.anchor = { ...anchor };
  }

  /**
   * Sets the absolute pose from heliocentric ecliptic coordinates (float64),
   * keeping the current anchor (re-anchoring happens separately).
   */
  setHelioPose(universe: Universe, posHelio: Vector3, quatEcl: Quaternion): void {
    const rot = this.anchorRotation(universe, this.anchor, _m);
    const inv = _q.copy(quaternionFromMatrix3(rot)).invert();
    const rotT = rot.transpose();
    this.position.copy(posHelio).sub(universe.get(this.anchor.body).position).applyMatrix3(rotT);
    this.quaternion.copy(inv).multiply(quatEcl).normalize();
  }

  /** Chooses the most local anchor for the camera's current position. */
  chooseAnchor(universe: Universe): Anchor {
    let best: { body: BodyState; zone: number } | null = null;
    for (const body of universe.bodies) {
      if (body.id === 'sun') continue;
      const zoneMul = body.def.kind === 'moon' ? MOON_ZONE : (INERTIAL_ZONE[body.id] ?? DEFAULT_PLANET_ZONE);
      const isCurrent = body.id === this.anchor.body;
      const zone = body.radius * zoneMul * (isCurrent ? 1 + HYSTERESIS : 1 - HYSTERESIS);
      const d = this.relativeTo(universe, body, _rel).length();
      if (d < zone && (!best || zone < best.zone)) best = { body, zone };
    }
    if (!best) return { body: 'sun', rotating: false };
    if (best.body.id === 'earth') {
      const d = this.relativeTo(universe, best.body, _rel).length();
      const wasRotating = this.anchor.body === 'earth' && this.anchor.rotating;
      const limit = best.body.radius * EARTH_ROTATING_ZONE * (wasRotating ? 1 + HYSTERESIS : 1 - HYSTERESIS);
      return { body: 'earth', rotating: d < limit };
    }
    return { body: best.body.id, rotating: false };
  }

  /** Unit vectors of the camera basis in anchor axes. */
  forward(out = new Vector3()): Vector3 {
    return out.set(0, 0, -1).applyQuaternion(this.quaternion);
  }

  up(out = new Vector3()): Vector3 {
    return out.set(0, 1, 0).applyQuaternion(this.quaternion);
  }

  right(out = new Vector3()): Vector3 {
    return out.set(1, 0, 0).applyQuaternion(this.quaternion);
  }

  /** Points the camera along `dir` (anchor axes) keeping `up` as close as possible. */
  lookDirection(dir: Vector3, up: Vector3): void {
    const z = dir.clone().normalize().negate();
    let x = up.clone().cross(z);
    if (x.lengthSq() < 1e-12) x = new Vector3(1, 0, 0).cross(z);
    if (x.lengthSq() < 1e-12) x = new Vector3(0, 1, 0).cross(z);
    x.normalize();
    const y = z.clone().cross(x);
    const m = new Matrix3().set(x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z);
    quaternionFromMatrix3(m, this.quaternion);
  }
}
