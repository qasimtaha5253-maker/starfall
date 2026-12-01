/**
 * Two-body propagation of heliocentric osculating elements (JPL SBDB:
 * ecliptic & equinox J2000, angles in degrees, distances in AU, times in JD TDB).
 * Handles elliptic, parabolic and hyperbolic orbits (comets).
 */

/** Gaussian gravitational constant, rad/day (AU, solar masses). */
export const GAUSS_K = 0.01720209895;
const DEG = Math.PI / 180;

export interface OrbitalElements {
  /** Osculation epoch, JD TDB. */
  epoch: number;
  e: number;
  /** Semi-major axis (AU); null/NaN for open orbits. */
  a: number | null;
  /** Perihelion distance (AU). */
  q: number;
  i: number;
  /** Longitude of the ascending node. */
  om: number;
  /** Argument of perihelion. */
  w: number;
  /** Mean anomaly at epoch (deg), when given. */
  ma: number | null;
  /** Time of perihelion passage (JD TDB), when given. */
  tp: number | null;
}

/** Solves Kepler's equation M = E − e sin E (elliptic). */
export function solveKepler(M: number, e: number): number {
  const m = (((M % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; // −π..π
  let E = e < 0.8 ? m : Math.PI * Math.sign(m || 1);
  for (let k = 0; k < 50; k++) {
    const d = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-13) break;
  }
  return E;
}

/** Solves M = e sinh H − H (hyperbolic). */
export function solveHyperbolic(M: number, e: number): number {
  let H = Math.asinh(M / e);
  for (let k = 0; k < 60; k++) {
    const d = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
    H -= d;
    if (Math.abs(d) < 1e-13) break;
  }
  return H;
}

/** Perifocal (x toward perihelion, y along motion) → ecliptic J2000. */
function perifocalToEcliptic(el: OrbitalElements, xp: number, yp: number, out: [number, number, number]) {
  const w = el.w * DEG;
  const om = el.om * DEG;
  const i = el.i * DEG;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const x1 = xp * cw - yp * sw;
  const y1 = xp * sw + yp * cw;
  const y2 = y1 * Math.cos(i);
  const z2 = y1 * Math.sin(i);
  const co = Math.cos(om);
  const so = Math.sin(om);
  out[0] = x1 * co - y2 * so;
  out[1] = x1 * so + y2 * co;
  out[2] = z2;
  return out;
}

/** Heliocentric ecliptic J2000 position (AU) at a Julian date (TDB). */
export function positionAt(el: OrbitalElements, jd: number, out: [number, number, number] = [0, 0, 0]) {
  const e = el.e;
  if (e < 1 - 1e-9) {
    const a = el.a && Number.isFinite(el.a) ? el.a : el.q / (1 - e);
    const n = GAUSS_K / Math.pow(a, 1.5);
    const M =
      el.ma !== null && Number.isFinite(el.ma) ? el.ma * DEG + n * (jd - el.epoch) : n * (jd - el.tp!);
    const E = solveKepler(M, e);
    return perifocalToEcliptic(el, a * (Math.cos(E) - e), a * Math.sqrt(1 - e * e) * Math.sin(E), out);
  }
  const tp = el.tp ?? el.epoch;
  if (e > 1 + 1e-9) {
    const a = el.q / (e - 1); // |a|
    const n = GAUSS_K / Math.pow(a, 1.5);
    const H = solveHyperbolic(n * (jd - tp), e);
    return perifocalToEcliptic(el, a * (e - Math.cosh(H)), a * Math.sqrt(e * e - 1) * Math.sinh(H), out);
  }
  // Parabolic: Barker's equation, s = tan(ν/2), s³/3 + s = W.
  const W = (GAUSS_K * (jd - tp)) / Math.sqrt(2 * el.q ** 3);
  const y = Math.cbrt(1.5 * W + Math.sqrt(2.25 * W * W + 1));
  const s = y - 1 / y;
  const nu = 2 * Math.atan(s);
  const r = el.q * (1 + s * s);
  return perifocalToEcliptic(el, r * Math.cos(nu), r * Math.sin(nu), out);
}

/**
 * Points along the orbit (AU, ecliptic) for drawing. Closed orbits are sampled
 * uniformly in eccentric anomaly; open orbits in true anomaly up to `maxR`.
 */
export function orbitPoints(el: OrbitalElements, samples = 720, maxR = 80): Float64Array {
  const out = new Float64Array(samples * 3);
  const p: [number, number, number] = [0, 0, 0];
  const e = el.e;
  if (e < 1 - 1e-9) {
    const a = el.a && Number.isFinite(el.a) ? el.a : el.q / (1 - e);
    const b = a * Math.sqrt(1 - e * e);
    for (let k = 0; k < samples; k++) {
      const E = (2 * Math.PI * k) / samples;
      perifocalToEcliptic(el, a * (Math.cos(E) - e), b * Math.sin(E), p);
      out.set(p, k * 3);
    }
    return out;
  }
  // r(ν) = q(1+e)/(1+e cos ν), limited to r ≤ maxR.
  const nuMaxAsym = e > 1 ? Math.acos(-1 / e) - 1e-3 : Math.PI - 1e-3;
  const cosLimit = (el.q * (1 + e)) / maxR - 1;
  const nuMaxR = Math.acos(Math.max(-1, Math.min(1, cosLimit / e)));
  const nuMax = Math.min(nuMaxAsym, nuMaxR);
  for (let k = 0; k < samples; k++) {
    const nu = -nuMax + (2 * nuMax * k) / (samples - 1);
    const r = (el.q * (1 + e)) / (1 + e * Math.cos(nu));
    perifocalToEcliptic(el, r * Math.cos(nu), r * Math.sin(nu), p);
    out.set(p, k * 3);
  }
  return out;
}

/** Julian date (TDB ≈ TT) from astronomy-engine's TT days since J2000. */
export function jdFromTT(ttDays: number): number {
  return ttDays + 2451545.0;
}
