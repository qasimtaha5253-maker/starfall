/**
 * Stellar space motion: where each catalogue star is at a given epoch.
 *
 * stars.bin carries every star's J2000 position and its velocity relative to
 * the Sun (HYG: from Hipparcos / Gliese proper motions and, where known, radial
 * velocities). stars-gaia.bin carries Gaia DR3 proper motions and radial
 * velocities for the Hipparcos stars; {@link applyGaiaMotion} swaps those into
 * the velocities at load time. Motion is linear (constant velocity), which is
 * what star atlases and Gaia Sky use: over ±1 million years the Galaxy's own
 * rotation bends the paths by only about a degree.
 */
import { Matrix3, Vector3 } from 'three';
import { EQJ_TO_GAL } from '../engine/frames';

/** 1 km/s in light-years per year (= 1 / c in km/s). */
export const KMS_TO_LY_PER_YR = 1 / 299_792.458;
/** km/s per (arcsec/yr × pc): the tangential-velocity constant (1 AU per year in km/s). */
export const K_TANGENTIAL = 4.740470446;
export const LY_PER_PC = 3.261563777;
/** J2000.0 as Unix ms (catalogue positions are for this epoch). */
export const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
export const MS_PER_JULIAN_YEAR = 365.25 * 86_400_000;

/** Years since J2000.0 for a simulated time in Unix ms. */
export function yearsSinceJ2000(ms: number): number {
  return (ms - J2000_MS) / MS_PER_JULIAN_YEAR;
}

const GAL_TO_EQJ = new Matrix3().copy(EQJ_TO_GAL).transpose();

/**
 * Velocity (light-years per year, equatorial J2000 axes) from a star's
 * position and its proper motion (mas/yr; pmRa includes cos δ) and radial
 * velocity (km/s).
 */
export function velocityFromMotion(
  raDeg: number,
  decDeg: number,
  distPc: number,
  pmRaMas: number,
  pmDecMas: number,
  rvKms: number,
  out = new Vector3(),
): Vector3 {
  const a = (raDeg * Math.PI) / 180;
  const d = (decDeg * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cd = Math.cos(d);
  const sd = Math.sin(d);
  const vRa = K_TANGENTIAL * (pmRaMas / 1000) * distPc;
  const vDec = K_TANGENTIAL * (pmDecMas / 1000) * distPc;
  // r̂ = (cδ cα, cδ sα, sδ); êα = (−sα, cα, 0); êδ = (−sδ cα, −sδ sα, cδ)
  out.set(
    rvKms * cd * ca - vRa * sa - vDec * sd * ca,
    rvKms * cd * sa + vRa * ca - vDec * sd * sa,
    rvKms * sd + vDec * cd,
  );
  return out.multiplyScalar(KMS_TO_LY_PER_YR);
}

export interface GaiaMotion {
  count: number;
  index: Uint32Array;
  pmRa: Float32Array;
  pmDec: Float32Array;
  rv: Float32Array;
}

/** Decodes stars-gaia.bin (see scripts/build-stars.mjs). */
export function parseGaiaMotion(buf: ArrayBuffer): GaiaMotion {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'SFGM') throw new Error('Not a Starfall Gaia motion file');
  const count = dv.getUint32(8, true);
  const stride = dv.getUint32(12, true);
  const m: GaiaMotion = {
    count,
    index: new Uint32Array(count),
    pmRa: new Float32Array(count),
    pmDec: new Float32Array(count),
    rv: new Float32Array(count),
  };
  for (let k = 0; k < count; k++) {
    const o = 16 + k * stride;
    m.index[k] = dv.getUint32(o, true);
    m.pmRa[k] = dv.getFloat32(o + 4, true);
    m.pmDec[k] = dv.getFloat32(o + 8, true);
    m.rv[k] = dv.getFloat32(o + 12, true);
  }
  return m;
}

const _p = new Vector3();
const _v = new Vector3();
const _r = new Vector3();
const _ea = new Vector3();
const _ed = new Vector3();

/**
 * Replaces catalogue velocities with Gaia DR3 values where Gaia has them
 * (proper motion and radial velocity independently; NaN keeps the catalogue
 * value). Sets flag bit 2 (radial velocity known) when Gaia supplies one.
 * Returns the number of stars changed.
 */
export function applyGaiaMotion(
  positions: Float32Array,
  velocities: Float32Array,
  flags: Uint8Array,
  gaia: GaiaMotion,
): number {
  let changed = 0;
  for (let k = 0; k < gaia.count; k++) {
    const i = gaia.index[k];
    if (i * 3 + 2 >= positions.length) continue;
    _p.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).applyMatrix3(GAL_TO_EQJ);
    const distLy = _p.length();
    if (!(distLy > 0)) continue;
    _r.copy(_p).divideScalar(distLy);
    const cd = Math.hypot(_r.x, _r.y);
    const ca = cd > 1e-12 ? _r.x / cd : 1;
    const sa = cd > 1e-12 ? _r.y / cd : 0;
    _ea.set(-sa, ca, 0);
    _ed.set(-_r.z * ca, -_r.z * sa, cd);
    _v.set(velocities[i * 3], velocities[i * 3 + 1], velocities[i * 3 + 2]).applyMatrix3(GAL_TO_EQJ);
    // Current components (ly/yr): radial, along RA, along Dec.
    let vr = _v.dot(_r);
    let va = _v.dot(_ea);
    let vd = _v.dot(_ed);
    const distPc = distLy / LY_PER_PC;
    const pmRa = gaia.pmRa[k];
    const pmDec = gaia.pmDec[k];
    const rv = gaia.rv[k];
    if (Number.isFinite(pmRa) && Number.isFinite(pmDec)) {
      va = K_TANGENTIAL * (pmRa / 1000) * distPc * KMS_TO_LY_PER_YR;
      vd = K_TANGENTIAL * (pmDec / 1000) * distPc * KMS_TO_LY_PER_YR;
    }
    if (Number.isFinite(rv)) {
      vr = rv * KMS_TO_LY_PER_YR;
      flags[i] |= 4;
    }
    _v.copy(_r).multiplyScalar(vr).addScaledVector(_ea, va).addScaledVector(_ed, vd).applyMatrix3(EQJ_TO_GAL);
    velocities[i * 3] = _v.x;
    velocities[i * 3 + 1] = _v.y;
    velocities[i * 3 + 2] = _v.z;
    changed++;
  }
  return changed;
}

/** A star's galactic position (ly, relative to the Sun at that time) `years` after J2000. */
export function starPositionAt(
  cat: { positions: Float32Array; velocities: Float32Array },
  i: number,
  years: number,
  out = new Vector3(),
): Vector3 {
  return out.set(
    cat.positions[i * 3] + cat.velocities[i * 3] * years,
    cat.positions[i * 3 + 1] + cat.velocities[i * 3 + 1] * years,
    cat.positions[i * 3 + 2] + cat.velocities[i * 3 + 2] * years,
  );
}
