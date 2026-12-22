import { Matrix3, Quaternion, Vector3 } from 'three';
import { Body, GeoMoon, HelioVector, JupiterMoons, RotationAxis, type AstroTime } from 'astronomy-engine';
import { BODIES, type BodyDef, type BodyId } from '../data/bodies';
import { EQJ_TO_ECL, ecefToEclipticMatrix, quaternionFromMatrix3, rotationZ } from './frames';
import { METERS_PER_AU, SPEED_OF_LIGHT } from './units';

const AE_BODY: Partial<Record<BodyId, Body>> = {
  sun: Body.Sun,
  mercury: Body.Mercury,
  venus: Body.Venus,
  earth: Body.Earth,
  mars: Body.Mars,
  jupiter: Body.Jupiter,
  saturn: Body.Saturn,
  uranus: Body.Uranus,
  neptune: Body.Neptune,
  pluto: Body.Pluto,
};

/** Bodies whose spin axis astronomy-engine models (IAU WGCCRE). */
const AE_AXIS: Partial<Record<BodyId, Body>> = { ...AE_BODY, moon: Body.Moon };

const DEG = Math.PI / 180;
const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
/** Earth's mean orbital angular speed, rad/s (sidereal year). */
const EARTH_MEAN_MOTION = (2 * Math.PI) / (365.25636 * 86_400);

export interface BodyState {
  readonly def: BodyDef;
  readonly id: BodyId;
  /** Heliocentric J2000-ecliptic position, metres. */
  readonly position: Vector3;
  /** Body-fixed → ecliptic rotation (spin + axial tilt). */
  readonly rotation: Matrix3;
  /** Ecliptic → body-fixed. */
  readonly inverseRotation: Matrix3;
  readonly quaternion: Quaternion;
  /** Parent-equator inertial frame → ecliptic (no spin). Used for moon orbits and rings. */
  readonly equatorFrame: Matrix3;
  /** Equatorial radius, metres. */
  readonly radius: number;
  /** Polar radius, metres. */
  readonly polarRadius: number;
}

function rotationX(angle: number, out = new Matrix3()): Matrix3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return out.set(1, 0, 0, 0, c, -s, 0, s, c);
}

const _tmpM = new Matrix3();
const _tmpM2 = new Matrix3();
const _v = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();

function setFromAstroEqj(out: Vector3, v: { x: number; y: number; z: number }): Vector3 {
  return out.set(v.x, v.y, v.z).multiplyScalar(METERS_PER_AU).applyMatrix3(EQJ_TO_ECL);
}

/**
 * Body→EQJ rotation from IAU pole (α₀, δ₀) and prime-meridian angle W:
 * body→EQJ = Rz(90°+α₀) · Rx(90°−δ₀) · Rz(W)   (active rotations).
 */
export function poleToMatrix(raDeg: number, decDeg: number, spinDeg: number, out = new Matrix3()): Matrix3 {
  rotationZ((90 + raDeg) * DEG, out);
  out.multiply(rotationX((90 - decDeg) * DEG, _tmpM));
  if (spinDeg !== 0) out.multiply(rotationZ(spinDeg * DEG, _tmpM));
  return out;
}

/** JPL "Planetary Satellite Mean Elements" record (scripts/build-moons.mjs). */
export interface MoonElements {
  frame: 'laplace' | 'equatorial' | 'ecliptic';
  /** km */
  a: number;
  e: number;
  /** argument of periapsis, deg */
  w: number;
  /** mean anomaly at J2000, deg */
  M: number;
  /** inclination, deg */
  i: number;
  /** ascending node, deg */
  node: number;
  /** sidereal period, days */
  P: number;
  /** apsidal / nodal precession periods, years (null = none) */
  Papsis: number | null;
  Pnode: number | null;
  /** Laplace-plane pole (ICRF), deg */
  poleRa: number | null;
  poleDec: number | null;
}

const _frame = new Matrix3();

/**
 * Moon position (relative to its planet, ecliptic axes, metres) from JPL mean
 * elements: Kepler's equation for the mean anomaly, apsidal advance and nodal
 * regression (sign follows cos i, so retrograde Triton's node advances), then
 * the element frame (local Laplace plane, planet equator or J2000 ecliptic).
 */
export function moonPositionFromElements(
  el: MoonElements,
  daysSinceJ2000: number,
  parentEquatorFrame: Matrix3,
  out = new Vector3(),
): Vector3 {
  const years = daysSinceJ2000 / 365.25;
  const cosI = Math.cos(el.i * DEG);
  const w = (el.w + (el.Papsis ? (360 * years) / el.Papsis : 0)) * DEG;
  const node = (el.node - (el.Pnode ? (Math.sign(cosI) * 360 * years) / el.Pnode : 0)) * DEG;
  const M = ((el.M + (360 * daysSinceJ2000) / el.P) % 360) * DEG;
  const e = el.e;
  let E = M;
  for (let k = 0; k < 8; k++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const a = el.a * 1000;
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  // perifocal → reference plane: Rz(node) · Rx(i) · Rz(w)
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const x1 = xp * cw - yp * sw;
  const y1 = xp * sw + yp * cw;
  const ci = cosI;
  const si = Math.sin(el.i * DEG);
  const x2 = x1;
  const y2 = y1 * ci;
  const z2 = y1 * si;
  const co = Math.cos(node);
  const so = Math.sin(node);
  out.set(x2 * co - y2 * so, x2 * so + y2 * co, z2);
  if (el.frame === 'ecliptic') return out;
  if (el.frame === 'laplace' && el.poleRa !== null && el.poleDec !== null) {
    poleToMatrix(el.poleRa, el.poleDec, 0, _frame).premultiply(EQJ_TO_ECL);
    return out.applyMatrix3(_frame);
  }
  return out.applyMatrix3(parentEquatorFrame);
}

/**
 * Positions and orientations of every Solar-System body for the current
 * simulation time, in float64 heliocentric ecliptic metres.
 */
export class Universe {
  readonly bodies: BodyState[];
  /** JPL mean elements for moons (public/data/moons.json), when loaded. */
  moonElements: Record<string, MoonElements> | null = null;
  readonly byId = new Map<BodyId, BodyState>();
  time: AstroTime | null = null;

  constructor() {
    this.bodies = BODIES.map((def) => {
      const s: BodyState = {
        def,
        id: def.id,
        position: new Vector3(),
        rotation: new Matrix3(),
        inverseRotation: new Matrix3(),
        quaternion: new Quaternion(),
        equatorFrame: new Matrix3(),
        radius: def.radiusKm * 1000,
        polarRadius: def.polarRadiusKm * 1000,
      };
      this.byId.set(def.id, s);
      return s;
    });
  }

  get(id: BodyId): BodyState {
    return this.byId.get(id)!;
  }

  update(time: AstroTime): void {
    this.time = time;
    const daysSinceJ2000 = (time.date.getTime() - J2000_MS) / 86_400_000;

    // 1. Orientation frames for bodies with IAU rotation models.
    for (const s of this.bodies) {
      const aeAxis = AE_AXIS[s.id];
      if (s.id === 'earth') {
        ecefToEclipticMatrix(time, s.rotation);
        const axis = RotationAxis(Body.Earth, time);
        poleToMatrix(axis.ra * 15, axis.dec, 0, s.equatorFrame).premultiply(EQJ_TO_ECL);
      } else if (aeAxis) {
        const axis = RotationAxis(aeAxis, time);
        poleToMatrix(axis.ra * 15, axis.dec, axis.spin, s.rotation).premultiply(EQJ_TO_ECL);
        poleToMatrix(axis.ra * 15, axis.dec, 0, s.equatorFrame).premultiply(EQJ_TO_ECL);
      }
    }

    // 2. Positions: Sun, planets, Pluto.
    for (const s of this.bodies) {
      const ae = AE_BODY[s.id];
      if (s.id === 'sun') s.position.set(0, 0, 0);
      else if (ae) setFromAstroEqj(s.position, HelioVector(ae, time));
    }

    // 3. Moons.
    const earth = this.get('earth');
    const moon = this.get('moon').position;
    setFromAstroEqj(moon, GeoMoon(time));
    // Sunlight passes the Moon up to 1.3 s before or after it passes Earth, and both move at
    // 30 km/s: place the Moon where that light meets it, so eclipse shadows fall where they
    // are predicted (≈38 km; without it they would land about 40 s off).
    const lead = moon.dot(earth.position) / earth.position.length() / SPEED_OF_LIGHT;
    _v.set(-earth.position.y, earth.position.x, 0).multiplyScalar(EARTH_MEAN_MOTION * lead);
    moon.add(_v).add(earth.position);

    const jupiter = this.get('jupiter');
    const jm = JupiterMoons(time);
    setFromAstroEqj(this.get('io').position, jm.io).add(jupiter.position);
    setFromAstroEqj(this.get('europa').position, jm.europa).add(jupiter.position);
    setFromAstroEqj(this.get('ganymede').position, jm.ganymede).add(jupiter.position);
    setFromAstroEqj(this.get('callisto').position, jm.callisto).add(jupiter.position);

    for (const s of this.bodies) {
      const orbit = s.def.orbit;
      if (!orbit || !s.def.parent || ['io', 'europa', 'ganymede', 'callisto'].includes(s.id)) continue;
      const parent = this.get(s.def.parent);
      const el = this.moonElements?.[s.id];
      if (el) {
        moonPositionFromElements(el, daysSinceJ2000, parent.equatorFrame, s.position).add(parent.position);
        continue;
      }
      // Placeholder (no JPL elements loaded): circular orbit with approximate phase.
      const theta = (orbit.phase0 + (360 * daysSinceJ2000) / orbit.periodDays) * DEG;
      _v.set(Math.cos(theta), Math.sin(theta), 0).multiplyScalar(orbit.a * 1000);
      if (orbit.inclination) _v.applyMatrix3(rotationX(orbit.inclination * DEG, _tmpM2));
      s.position.copy(_v.applyMatrix3(parent.equatorFrame)).add(parent.position);
    }

    // 4. Tidally locked moons without an IAU model: +x faces the parent.
    for (const s of this.bodies) {
      if (s.def.kind !== 'moon' || AE_AXIS[s.id] || !s.def.parent) continue;
      const parent = this.get(s.def.parent);
      _x.copy(parent.position).sub(s.position).normalize();
      _z.set(0, 0, 1).applyMatrix3(parent.equatorFrame);
      _y.crossVectors(_z, _x).normalize();
      _z.crossVectors(_x, _y);
      s.rotation.set(_x.x, _y.x, _z.x, _x.y, _y.y, _z.y, _x.z, _y.z, _z.z);
      s.equatorFrame.copy(parent.equatorFrame);
    }

    for (const s of this.bodies) {
      s.inverseRotation.copy(s.rotation).transpose();
      quaternionFromMatrix3(s.rotation, s.quaternion);
    }
  }
}
