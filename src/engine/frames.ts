/**
 * Reference frames and float64 coordinate conversions.
 *
 * All maths here runs on the CPU in float64 (JavaScript numbers; three.js
 * `Vector3`/`Matrix3`/`Quaternion` store plain doubles). Nothing in this file
 * touches the GPU.
 *
 * Frames (all right-handed):
 *  - ECEF        Earth-centred, Earth-fixed. x → (0°N, 0°E), z → North Pole. metres.
 *  - EQJ         J2000 mean equator & equinox (ICRF-aligned). Used for RA/Dec.
 *  - EQD         True equator & equinox of date.
 *  - ECL         J2000 mean ecliptic & equinox. The Solar-System frame.
 *  - GAL         IAU galactic: x → Galactic Centre (l=0,b=0), z → North Galactic Pole.
 */
import { Matrix3, Quaternion, Vector3, Matrix4 } from 'three';
import {
  Rotation_EQD_EQJ,
  Rotation_EQJ_ECL,
  Rotation_EQJ_GAL,
  SiderealTime,
  type AstroTime,
  type RotationMatrix,
} from 'astronomy-engine';
import { METERS_PER_LY } from './units';

// ---------------------------------------------------------------------------
// WGS84 ellipsoid
// ---------------------------------------------------------------------------
export const WGS84_A = 6_378_137.0;
export const WGS84_F = 1 / 298.257223563;
export const WGS84_B = WGS84_A * (1 - WGS84_F);
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);

const DEG = Math.PI / 180;

export interface Geodetic {
  /** Geodetic latitude, degrees. */
  lat: number;
  /** Longitude, degrees in (-180, 180]. */
  lon: number;
  /** Height above the WGS84 ellipsoid, metres. */
  height: number;
}

/** Geodetic latitude/longitude/height → ECEF metres. */
export function geodeticToEcef(latDeg: number, lonDeg: number, height: number, out = new Vector3()): Vector3 {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return out.set(
    (n + height) * cosLat * Math.cos(lon),
    (n + height) * cosLat * Math.sin(lon),
    (n * (1 - WGS84_E2) + height) * sinLat,
  );
}

/** ECEF metres → geodetic latitude/longitude/height (iterative, sub-mm accurate). */
export function ecefToGeodetic(p: Vector3, out: Geodetic = { lat: 0, lon: 0, height: 0 }): Geodetic {
  const { x, y, z } = p;
  const rho = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  if (rho < 1e-9) {
    out.lat = z >= 0 ? 90 : -90;
    out.lon = 0;
    out.height = Math.abs(z) - WGS84_B;
    return out;
  }
  let lat = Math.atan2(z, rho * (1 - WGS84_E2));
  let height = 0;
  for (let i = 0; i < 6; i++) {
    const sinLat = Math.sin(lat);
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
    const cosLat = Math.cos(lat);
    height = Math.abs(cosLat) > 0.5 ? rho / cosLat - n : z / sinLat - n * (1 - WGS84_E2);
    lat = Math.atan2(z, rho * (1 - (WGS84_E2 * n) / (n + height)));
  }
  out.lat = lat / DEG;
  out.lon = lon / DEG;
  out.height = height;
  return out;
}

/**
 * Local East-North-Up basis at a geodetic position, as the columns of a
 * matrix mapping ENU → ECEF.
 */
export function enuToEcefMatrix(latDeg: number, lonDeg: number, out = new Matrix3()): Matrix3 {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const sl = Math.sin(lat);
  const cl = Math.cos(lat);
  const so = Math.sin(lon);
  const co = Math.cos(lon);
  // columns: east, north, up
  return out.set(-so, -sl * co, cl * co, co, -sl * so, cl * so, 0, cl, sl);
}

/** Geodetic surface normal (unit "up") at an ECEF position. */
export function geodeticUp(p: Vector3, out = new Vector3()): Vector3 {
  // Gradient of the ellipsoid function: (x/a², y/a², z/b²)
  return out.set(p.x / (WGS84_A * WGS84_A), p.y / (WGS84_A * WGS84_A), p.z / (WGS84_B * WGS84_B)).normalize();
}

// ---------------------------------------------------------------------------
// Celestial frames
// ---------------------------------------------------------------------------

/** Converts an astronomy-engine RotationMatrix into a three.js Matrix3 (same mapping). */
export function astroRotationToMatrix3(r: RotationMatrix, out = new Matrix3()): Matrix3 {
  const m = r.rot;
  // astronomy-engine applies x' = Σ_j rot[j][i] · v_j
  return out.set(m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]);
}

/** J2000 equatorial → J2000 ecliptic. */
export const EQJ_TO_ECL: Readonly<Matrix3> = astroRotationToMatrix3(Rotation_EQJ_ECL());
/** J2000 ecliptic → J2000 equatorial. */
export const ECL_TO_EQJ: Readonly<Matrix3> = EQJ_TO_ECL.clone().transpose();
/** J2000 equatorial → galactic. */
export const EQJ_TO_GAL: Readonly<Matrix3> = astroRotationToMatrix3(Rotation_EQJ_GAL());
/** Galactic → J2000 equatorial. */
export const GAL_TO_EQJ: Readonly<Matrix3> = EQJ_TO_GAL.clone().transpose();
/** J2000 ecliptic → galactic. */
export const ECL_TO_GAL: Readonly<Matrix3> = EQJ_TO_GAL.clone().multiply(ECL_TO_EQJ);
/** Galactic → J2000 ecliptic. */
export const GAL_TO_ECL: Readonly<Matrix3> = ECL_TO_GAL.clone().transpose();

/**
 * Position of the Sun in the galactocentric galactic frame, light-years.
 * R₀ = 8.178 kpc (GRAVITY 2019) ≈ 26 670 ly; z☉ ≈ 20.8 pc ≈ 68 ly above the plane.
 * The Galactic Centre lies along +x from the Sun, so the Sun sits at −R₀.
 */
export const SUN_GALACTIC_LY: Readonly<Vector3> = new Vector3(-26_670, 0, 68);

/** RA/Dec (degrees, J2000) + distance → J2000 equatorial cartesian (same unit as distance). */
export function raDecToEquatorial(
  raDeg: number,
  decDeg: number,
  distance: number,
  out = new Vector3(),
): Vector3 {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  const cd = Math.cos(dec);
  return out.set(distance * cd * Math.cos(ra), distance * cd * Math.sin(ra), distance * Math.sin(dec));
}

/** Cartesian → spherical lon/lat (degrees) + radius. lon in [0, 360). */
export function cartesianToSpherical(v: Vector3): { lon: number; lat: number; r: number } {
  const r = v.length();
  if (r === 0) return { lon: 0, lat: 0, r: 0 };
  let lon = Math.atan2(v.y, v.x) / DEG;
  if (lon < 0) lon += 360;
  return { lon, lat: Math.asin(Math.max(-1, Math.min(1, v.z / r))) / DEG, r };
}

/**
 * RA/Dec (deg) + distance (ly) → galactocentric galactic cartesian, light-years.
 * Used for stars, nebulae and galaxies.
 */
export function raDecDistToGalactic(
  raDeg: number,
  decDeg: number,
  distLy: number,
  out = new Vector3(),
): Vector3 {
  raDecToEquatorial(raDeg, decDeg, distLy, out);
  out.applyMatrix3(EQJ_TO_GAL);
  return out.add(SUN_GALACTIC_LY);
}

/** RA/Dec (deg) → galactic longitude / latitude (deg). */
export function raDecToGalacticLB(raDeg: number, decDeg: number): { l: number; b: number } {
  const v = raDecToEquatorial(raDeg, decDeg, 1).applyMatrix3(EQJ_TO_GAL);
  const s = cartesianToSpherical(v);
  return { l: s.lon, b: s.lat };
}

/** Heliocentric ecliptic metres → galactocentric galactic light-years. */
export function eclipticMetersToGalacticLy(v: Vector3, out = new Vector3()): Vector3 {
  return out.copy(v).applyMatrix3(ECL_TO_GAL).divideScalar(METERS_PER_LY).add(SUN_GALACTIC_LY);
}

/** Galactocentric galactic light-years → heliocentric ecliptic metres. */
export function galacticLyToEclipticMeters(v: Vector3, out = new Vector3()): Vector3 {
  return out.copy(v).sub(SUN_GALACTIC_LY).multiplyScalar(METERS_PER_LY).applyMatrix3(GAL_TO_ECL);
}

// ---------------------------------------------------------------------------
// Earth rotation
// ---------------------------------------------------------------------------

/** Rotation about +z by `angle` radians. */
export function rotationZ(angle: number, out = new Matrix3()): Matrix3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return out.set(c, -s, 0, s, c, 0, 0, 0, 1);
}

/** Greenwich apparent sidereal time, radians. */
export function greenwichSiderealAngle(time: AstroTime): number {
  return (SiderealTime(time) * 15 * Math.PI) / 180;
}

/**
 * Rotation matrix ECEF → J2000 ecliptic at `time`:
 *   ECL ← EQJ ← EQD (precession + nutation) ← Rz(GAST) ← ECEF.
 * Polar motion (< 0.5″) is ignored.
 */
export function ecefToEclipticMatrix(time: AstroTime, out = new Matrix3()): Matrix3 {
  const spin = rotationZ(greenwichSiderealAngle(time));
  const eqdToEqj = astroRotationToMatrix3(Rotation_EQD_EQJ(time));
  return out.copy(EQJ_TO_ECL).multiply(eqdToEqj).multiply(spin);
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const _m4 = new Matrix4();

/** Quaternion representing a (pure rotation) Matrix3. */
export function quaternionFromMatrix3(m: Matrix3, out = new Quaternion()): Quaternion {
  const e = m.elements; // column-major
  _m4.set(e[0], e[3], e[6], 0, e[1], e[4], e[7], 0, e[2], e[5], e[8], 0, 0, 0, 0, 1);
  return out.setFromRotationMatrix(_m4);
}

/** Ray / ellipsoid (axis-aligned in its own frame) intersection; returns nearest t ≥ 0 or -1. */
export function intersectRayEllipsoid(origin: Vector3, dir: Vector3, a: number, b: number): number {
  // Scale z so the ellipsoid becomes a sphere of radius a.
  const k = a / b;
  const ox = origin.x;
  const oy = origin.y;
  const oz = origin.z * k;
  const dx = dir.x;
  const dy = dir.y;
  const dz = dir.z * k;
  const A = dx * dx + dy * dy + dz * dz;
  const B = 2 * (ox * dx + oy * dy + oz * dz);
  const C = ox * ox + oy * oy + oz * oz - a * a;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  // Numerically stable roots
  const q = B < 0 ? -0.5 * (B - sq) : -0.5 * (B + sq);
  let t0 = q / A;
  let t1 = q !== 0 ? C / q : t0;
  if (t0 > t1) [t0, t1] = [t1, t0];
  if (t1 < 0) return -1;
  return t0 >= 0 ? t0 : t1;
}
