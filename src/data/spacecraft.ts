/**
 * Spacecraft: what they are, where their positions come from, and how to
 * evaluate them.
 *
 *  - Earth orbiters (ISS, Hubble): two-line element sets from CelesTrak,
 *    propagated with SGP4 (satellite.js). Element sets go stale within weeks,
 *    so these craft are shown only near the date of their elements.
 *  - Deep-space craft (JWST, Voyager 1 & 2, Gaia): JPL Horizons vectors
 *    (position + velocity) built into public/data/spacecraft.json by
 *    scripts/build-spacecraft.mjs, interpolated with cubic Hermite splines.
 */
import type { AstroTime } from 'astronomy-engine';
import { gstime, propagate, twoline2satrec, type SatRec } from 'satellite.js';
import { Matrix3, Vector3 } from 'three';

export type SpacecraftId = 'iss' | 'hubble' | 'jwst' | 'voyager-1' | 'voyager-2' | 'gaia';
export type CraftIcon = 'station' | 'telescope' | 'webb' | 'probe' | 'gaia';

export interface SpacecraftInfo {
  id: SpacecraftId;
  name: string;
  /** Short label for the 3D view. */
  label: string;
  aliases: string[];
  wiki: string;
  /** Info-panel type line. */
  type: string;
  source: 'tle' | 'horizons';
  icon: CraftIcon;
  /** Radius of the bounding sphere of the 3D model (m). */
  radius: number;
  /** Search subtitle. */
  blurb: string;
  facts: Record<string, string>;
  /** Shown in the panel under the facts. */
  note?: string;
}

export const SPACECRAFT: readonly SpacecraftInfo[] = [
  {
    id: 'iss',
    name: 'International Space Station',
    label: 'ISS',
    aliases: ['ISS', 'Space Station', 'Zarya'],
    wiki: 'International Space Station',
    type: 'Space station',
    source: 'tle',
    icon: 'station',
    radius: 56,
    blurb: 'Crewed laboratory in low Earth orbit',
    facts: {
      'First module': '20 November 1998',
      Size: '109 m × 73 m',
      Partners: 'NASA, Roscosmos, ESA, JAXA, CSA',
    },
  },
  {
    id: 'hubble',
    name: 'Hubble Space Telescope',
    label: 'Hubble',
    aliases: ['Hubble', 'HST'],
    wiki: 'Hubble Space Telescope',
    type: 'Space telescope',
    source: 'tle',
    icon: 'telescope',
    radius: 8,
    blurb: 'Optical telescope in low Earth orbit',
    facts: {
      Launched: '24 April 1990',
      Mirror: '2.4 m',
      Length: '13.2 m',
      Operators: 'NASA, ESA',
    },
  },
  {
    id: 'jwst',
    name: 'James Webb Space Telescope',
    label: 'JWST',
    aliases: ['JWST', 'Webb', 'Webb Space Telescope'],
    wiki: 'James Webb Space Telescope',
    type: 'Space telescope',
    source: 'horizons',
    icon: 'webb',
    radius: 11,
    blurb: 'Infrared telescope at Sun–Earth L2',
    facts: {
      Launched: '25 December 2021',
      Mirror: '6.5 m, 18 segments',
      Sunshield: '21 m × 14 m',
      Orbit: 'Halo orbit around Sun–Earth L2',
      Operators: 'NASA, ESA, CSA',
    },
  },
  {
    id: 'voyager-1',
    name: 'Voyager 1',
    label: 'Voyager 1',
    aliases: ['Voyager'],
    wiki: 'Voyager 1',
    type: 'Space probe',
    source: 'horizons',
    icon: 'probe',
    radius: 8,
    blurb: 'Farthest human-made object, in interstellar space',
    facts: {
      Launched: '5 September 1977',
      Flybys: 'Jupiter 1979, Saturn 1980',
      'Interstellar space': 'Since 25 August 2012',
    },
  },
  {
    id: 'voyager-2',
    name: 'Voyager 2',
    label: 'Voyager 2',
    aliases: ['Voyager'],
    wiki: 'Voyager 2',
    type: 'Space probe',
    source: 'horizons',
    icon: 'probe',
    radius: 8,
    blurb: 'The only craft to visit Uranus and Neptune',
    facts: {
      Launched: '20 August 1977',
      Flybys: 'Jupiter 1979, Saturn 1981, Uranus 1986, Neptune 1989',
      'Interstellar space': 'Since 5 November 2018',
    },
  },
  {
    id: 'gaia',
    name: 'Gaia',
    label: 'Gaia',
    aliases: ['Gaia spacecraft', 'Gaia space observatory'],
    wiki: 'Gaia (spacecraft)',
    type: 'Space observatory',
    source: 'horizons',
    icon: 'gaia',
    radius: 6,
    blurb: 'Mapped two billion stars from Sun–Earth L2',
    facts: {
      Launched: '19 December 2013',
      Retired: '27 March 2025',
      Sunshield: '10 m across',
      Operator: 'ESA',
    },
    note: 'Gaia measured the positions and motions of about two billion stars — the moving stars in this app use them. It was switched off in March 2025 and now drifts in its own orbit around the Sun; its path is shown until 2030.',
  },
];

export const spacecraftInfo = (id: string): SpacecraftInfo | undefined => SPACECRAFT.find((s) => s.id === id);
export const craftTargetId = (id: SpacecraftId): string => `craft:${id}`;

// ---------------------------------------------------------------------------
// Data file
// ---------------------------------------------------------------------------

export interface TrajectorySegment {
  /** Centre of the vectors. */
  c: 'sun' | 'earth';
  /** TDB days since J2000.0. */
  t: number[];
  /** km, J2000 ecliptic (flat xyz). */
  p: number[];
  /** km/s (flat xyz). */
  v: number[];
}

export interface TrajectoryRecord {
  id: SpacecraftId;
  segs: TrajectorySegment[];
}

export interface TleRecord {
  id: SpacecraftId;
  norad: number;
  name: string;
  l1: string;
  l2: string;
}

export interface SpacecraftData {
  v: 1;
  updated: string;
  tle: TleRecord[];
  craft: TrajectoryRecord[];
}

export function isSpacecraftData(x: unknown): x is SpacecraftData {
  const d = x as SpacecraftData;
  return !!d && d.v === 1 && Array.isArray(d.tle) && Array.isArray(d.craft);
}

// ---------------------------------------------------------------------------
// Hermite trajectories
// ---------------------------------------------------------------------------

const SEC_PER_DAY = 86_400;

/**
 * Position (km) and velocity (km/s) at `t` (TDB days since J2000) on one
 * segment, by cubic Hermite interpolation; false outside the segment.
 */
export function segmentState(seg: TrajectorySegment, t: number, pos: Vector3, vel?: Vector3): boolean {
  const T = seg.t;
  const n = T.length;
  if (n === 0 || t < T[0] || t > T[n - 1]) return false;
  if (n === 1) {
    pos.set(seg.p[0], seg.p[1], seg.p[2]);
    vel?.set(seg.v[0], seg.v[1], seg.v[2]);
    return true;
  }
  // Binary search for the interval [i, i+1] containing t.
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (T[mid] <= t) lo = mid;
    else hi = mid;
  }
  const h = T[hi] - T[lo];
  const s = (t - T[lo]) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = (s3 - 2 * s2 + s) * h * SEC_PER_DAY;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = (s3 - s2) * h * SEC_PER_DAY;
  const a = 3 * lo;
  const b = 3 * hi;
  const P = seg.p;
  const V = seg.v;
  pos.set(
    h00 * P[a] + h10 * V[a] + h01 * P[b] + h11 * V[b],
    h00 * P[a + 1] + h10 * V[a + 1] + h01 * P[b + 1] + h11 * V[b + 1],
    h00 * P[a + 2] + h10 * V[a + 2] + h01 * P[b + 2] + h11 * V[b + 2],
  );
  if (vel) {
    // Derivatives of the basis with respect to time (per second).
    const inv = 1 / (h * SEC_PER_DAY);
    const d00 = (6 * s2 - 6 * s) * inv;
    const d10 = 3 * s2 - 4 * s + 1;
    const d01 = (-6 * s2 + 6 * s) * inv;
    const d11 = 3 * s2 - 2 * s;
    vel.set(
      d00 * P[a] + d10 * V[a] + d01 * P[b] + d11 * V[b],
      d00 * P[a + 1] + d10 * V[a + 1] + d01 * P[b + 1] + d11 * V[b + 1],
      d00 * P[a + 2] + d10 * V[a + 2] + d01 * P[b + 2] + d11 * V[b + 2],
    );
  }
  return true;
}

/** Time span (TDB days since J2000) covered by a trajectory. */
export function trajectorySpan(tr: TrajectoryRecord): [number, number] {
  const first = tr.segs[0];
  const last = tr.segs[tr.segs.length - 1];
  return [first.t[0], last.t[last.t.length - 1]];
}

/** The segment covering `t`, or null outside the trajectory. */
export function segmentAt(tr: TrajectoryRecord, t: number): TrajectorySegment | null {
  for (const s of tr.segs) if (t >= s.t[0] && t <= s.t[s.t.length - 1]) return s;
  return null;
}

/**
 * Polyline through a segment for drawing: each Hermite interval is split so
 * the direction of travel turns by at most ~2° between vertices.
 * Returns flat km positions (relative to the segment centre) and times.
 */
export function segmentPolyline(seg: TrajectorySegment, from = -Infinity, to = Infinity) {
  const pts: number[] = [];
  const times: number[] = [];
  const p = new Vector3();
  const va = new Vector3();
  const vb = new Vector3();
  const n = seg.t.length;
  for (let i = 0; i < n - 1; i++) {
    const t0 = seg.t[i];
    const t1 = seg.t[i + 1];
    if (t1 < from || t0 > to) continue;
    va.set(seg.v[3 * i], seg.v[3 * i + 1], seg.v[3 * i + 2]);
    vb.set(seg.v[3 * i + 3], seg.v[3 * i + 4], seg.v[3 * i + 5]);
    const turn = va.lengthSq() > 0 && vb.lengthSq() > 0 ? va.angleTo(vb) : 0;
    const k = Math.min(48, 1 + Math.ceil(turn / 0.035));
    for (let j = 0; j < k; j++) {
      const t = t0 + ((t1 - t0) * j) / k;
      if (t < from || t > to) continue;
      segmentState(seg, t, p);
      pts.push(p.x, p.y, p.z);
      times.push(t);
    }
  }
  const tl = Math.min(to, seg.t[n - 1]);
  if (tl >= seg.t[0] && tl >= from) {
    segmentState(seg, tl, p);
    pts.push(p.x, p.y, p.z);
    times.push(tl);
  }
  return { pts, times };
}

// ---------------------------------------------------------------------------
// Earth orbiters (SGP4)
// ---------------------------------------------------------------------------

/** Days on either side of the element-set epoch in which an orbiter is shown. */
export const TLE_VALID_DAYS = 45;
const EARTH_RADIUS_KM = 6378.137;
const MU_EARTH = 398_600.4418; // km³/s²

export interface Orbiter {
  record: TleRecord;
  satrec: SatRec;
  /** Element-set epoch, UTC Julian date. */
  epochJd: number;
}

export function makeOrbiter(record: TleRecord): Orbiter | null {
  try {
    const satrec = twoline2satrec(record.l1, record.l2);
    if (satrec.error) return null;
    return { record, satrec, epochJd: satrec.jdsatepoch };
  } catch {
    return null;
  }
}

/** UTC Julian date of a JS date. */
export const dateToJd = (d: Date): number => d.getTime() / 86_400_000 + 2440587.5;

/** Whether the element set is close enough to `date` to trust. */
export function orbiterValid(o: Orbiter, date: Date): boolean {
  return Math.abs(dateToJd(date) - o.epochJd) <= TLE_VALID_DAYS;
}

/** SGP4 position (km) and velocity (km/s) in TEME; false if propagation fails. */
export function temePosition(o: Orbiter, date: Date, out: Vector3, vel?: Vector3): boolean {
  const r = propagate(o.satrec, date);
  const p = r?.position;
  if (!p || typeof p !== 'object') return false;
  out.set(p.x, p.y, p.z);
  const v = r.velocity;
  if (vel && v && typeof v === 'object') vel.set(v.x, v.y, v.z);
  return Number.isFinite(out.x);
}

/**
 * TEME → J2000 ecliptic at `date`, given Earth's body-fixed → ecliptic
 * rotation at that date: TEME = Rz(GMST) · Earth-fixed, so
 * ecliptic = R_earth · Rz(−GMST) · TEME. Using the app's own Earth rotation
 * keeps ground tracks exactly over the drawn globe.
 */
export function temeToEclipticMatrix(earthRotation: Matrix3, date: Date, out = new Matrix3()): Matrix3 {
  const g = gstime(date);
  const c = Math.cos(g);
  const s = Math.sin(g);
  // Rz(−g): Earth-fixed ← TEME
  const rz = new Matrix3().set(c, s, 0, -s, c, 0, 0, 0, 1);
  return out.copy(earthRotation).multiply(rz);
}

/** Mean orbit of an element set: period (min), perigee / apogee altitude (km), inclination (°). */
export function orbitSummary(o: Orbiter) {
  const n = o.satrec.no / 60; // rad/s
  const a = Math.cbrt(MU_EARTH / (n * n));
  const e = o.satrec.ecco;
  return {
    periodMin: (2 * Math.PI) / o.satrec.no,
    perigeeKm: a * (1 - e) - EARTH_RADIUS_KM,
    apogeeKm: a * (1 + e) - EARTH_RADIUS_KM,
    inclinationDeg: (o.satrec.inclo * 180) / Math.PI,
    speedKmS: Math.sqrt(MU_EARTH / a),
  };
}

// ---------------------------------------------------------------------------
// Ephemeris: where each craft is now
// ---------------------------------------------------------------------------

/** What positions need from the app's Earth (a BodyState fits). */
export interface EarthFrame {
  /** Heliocentric ecliptic position (m). */
  position: Vector3;
  /** Earth-fixed → ecliptic rotation. */
  rotation: Matrix3;
}

const _km = new Vector3();
const _kmv = new Vector3();
const _teme = new Matrix3();

/** Holds the loaded trajectories and element sets and evaluates them. */
export class SpacecraftEphemeris {
  private readonly orbiters = new Map<SpacecraftId, Orbiter>();
  private readonly tracks = new Map<SpacecraftId, TrajectoryRecord>();
  /** Bumped whenever data change (for caches). */
  version = 0;

  setData(d: SpacecraftData): void {
    for (const t of d.craft) if (spacecraftInfo(t.id) && t.segs.length) this.tracks.set(t.id, t);
    this.mergeTle(d.tle);
  }

  /** Adds element sets, keeping whichever is newer per craft. Returns true if any changed. */
  mergeTle(records: TleRecord[]): boolean {
    let changed = false;
    for (const r of records) {
      if (!spacecraftInfo(r.id)) continue;
      const o = makeOrbiter(r);
      const old = this.orbiters.get(r.id);
      if (o && (!old || o.epochJd > old.epochJd)) {
        this.orbiters.set(r.id, o);
        changed = true;
      }
    }
    if (changed) this.version++;
    return changed;
  }

  orbiter(id: SpacecraftId): Orbiter | undefined {
    return this.orbiters.get(id);
  }

  track(id: SpacecraftId): TrajectoryRecord | undefined {
    return this.tracks.get(id);
  }

  /** Whether there are any data for the craft. */
  has(id: SpacecraftId): boolean {
    return this.orbiters.has(id) || this.tracks.has(id);
  }

  /**
   * Heliocentric J2000-ecliptic position (m) at `time` (Earth given at the
   * same time); `vel` gets the velocity relative to Earth or the Sun (m/s).
   * False when the craft has no known position then.
   */
  position(id: SpacecraftId, time: AstroTime, earth: EarthFrame, out: Vector3, vel?: Vector3): boolean {
    const o = this.orbiters.get(id);
    if (o) {
      if (!orbiterValid(o, time.date) || !temePosition(o, time.date, _km, _kmv)) return false;
      temeToEclipticMatrix(earth.rotation, time.date, _teme);
      out.copy(_km).applyMatrix3(_teme).multiplyScalar(1000).add(earth.position);
      vel?.copy(_kmv).applyMatrix3(_teme).multiplyScalar(1000);
      return true;
    }
    const tr = this.tracks.get(id);
    const seg = tr ? segmentAt(tr, time.tt) : null;
    if (!seg || !segmentState(seg, time.tt, _km, _kmv)) return false;
    out.copy(_km).multiplyScalar(1000);
    if (seg.c === 'earth') out.add(earth.position);
    vel?.copy(_kmv).multiplyScalar(1000);
    return true;
  }

  /**
   * Like {@link position}, but outside the data returns where the craft was
   * (or will be) at the nearest covered time — or Earth for an orbiter — so
   * navigation still has somewhere to go. Returns whether that is the true
   * position now.
   */
  positionOrNearest(id: SpacecraftId, time: AstroTime, earth: EarthFrame, out: Vector3): boolean {
    if (this.position(id, time, earth, out)) return true;
    const tr = this.tracks.get(id);
    if (tr) {
      const [a, b] = trajectorySpan(tr);
      const t = Math.min(b, Math.max(a, time.tt));
      const seg = segmentAt(tr, t);
      if (seg && segmentState(seg, t, _km)) {
        out.copy(_km).multiplyScalar(1000);
        if (seg.c === 'earth') out.add(earth.position);
        return false;
      }
    }
    out.copy(earth.position);
    return false;
  }

  /** When the craft has positions: [from, to] as dates, or null if unknown. */
  coverage(id: SpacecraftId): [Date, Date] | null {
    const o = this.orbiters.get(id);
    const day = 86_400_000;
    if (o) {
      const ms = (o.epochJd - 2440587.5) * day;
      return [new Date(ms - TLE_VALID_DAYS * day), new Date(ms + TLE_VALID_DAYS * day)];
    }
    const tr = this.tracks.get(id);
    if (!tr) return null;
    const [a, b] = trajectorySpan(tr);
    const J2000_MS = Date.UTC(2000, 0, 1, 12);
    return [new Date(J2000_MS + a * day), new Date(J2000_MS + b * day)];
  }
}
