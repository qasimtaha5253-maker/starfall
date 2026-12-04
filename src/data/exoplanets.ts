/**
 * Exoplanets from the NASA Exoplanet Archive (scripts/build-exoplanets.mjs):
 * host systems with each planet's measured orbit and properties, plus the
 * orbit geometry used to place the planets around their stars.
 *
 * Orbits use the archive's period, semi-major axis, eccentricity, inclination
 * (to the sky plane), argument of periastron and transit time. The position
 * angle of the ascending node is almost never measured: it is taken as 0
 * (node pointing to celestial north), which leaves every measured quantity
 * as observed: transiting planets cross the face of their star as seen from
 * Earth, at their real transit times.
 */
import { Vector3 } from 'three';
import { EQJ_TO_ECL, raDecToEquatorial } from '../engine/frames';

export interface ExoPlanet {
  /** Full name, e.g. "TRAPPIST-1 e". */
  n: string;
  /** Discovery method, year, facility. */
  dm?: string;
  y?: number;
  f?: string;
  /** Orbital period (days), semi-major axis (AU), eccentricity, inclination (°), argument of periastron (°). */
  P?: number;
  a?: number;
  e?: number;
  inc?: number;
  w?: number;
  /** Mid-transit time (JD). */
  tc?: number;
  /** Radius (Earth radii), mass (Earth masses) and how the mass was obtained. */
  R?: number;
  M?: number;
  mp?: string;
  /** Equilibrium temperature (K), insolation (Earth = 1). */
  T?: number;
  S?: number;
}

export interface ExoHost {
  n: string;
  /** Index in the star catalogue, −1 when the host is not in it. */
  i: number;
  ra: number;
  dec: number;
  /** Distance (pc). */
  d: number;
  /** Effective temperature (K), radius (R☉), mass (M☉), spectral type, V magnitude. */
  t?: number;
  r?: number;
  m?: number;
  s?: string;
  v?: number;
  p: ExoPlanet[];
}

export interface ExoplanetCatalog {
  /** Archive snapshot (ISO week of the build download). */
  updated: string;
  hosts: ExoHost[];
}

export function isExoplanetCatalog(d: unknown): d is ExoplanetCatalog {
  const x = d as ExoplanetCatalog;
  return !!x && Array.isArray(x.hosts);
}

export const EARTH_RADIUS_M = 6.371e6;
export const SUN_RADIUS_M = 6.957e8;
const DEG = Math.PI / 180;
const TWO_PI = Math.PI * 2;

/** The part of a planet's name after its host's, e.g. "e" for "TRAPPIST-1 e". */
export function planetLetter(host: ExoHost, p: ExoPlanet): string {
  return p.n.startsWith(host.n) ? p.n.slice(host.n.length).trim() || p.n : p.n;
}

/** Semi-major axis (AU): measured, else from the period and the star's mass (Kepler's third law). */
export function semiMajorAxisAU(p: ExoPlanet, host: ExoHost): number | null {
  if (p.a && p.a > 0) return p.a;
  if (p.P && p.P > 0) return Math.cbrt((host.m && host.m > 0 ? host.m : 1) * (p.P / 365.25) ** 2);
  return null;
}

/** Orbital period (days): measured, else from the semi-major axis. */
export function periodDays(p: ExoPlanet, host: ExoHost): number | null {
  if (p.P && p.P > 0) return p.P;
  const a = semiMajorAxisAU(p, host);
  return a ? Math.sqrt(a ** 3 / (host.m && host.m > 0 ? host.m : 1)) * 365.25 : null;
}

/** Inclination to the sky plane (°): measured, else edge-on for transiting planets, else 60° (assumed). */
export function inclinationDeg(p: ExoPlanet): { deg: number; assumed: boolean } {
  if (p.inc !== undefined) return { deg: p.inc, assumed: false };
  return { deg: p.dm === 'Transit' ? 90 : 60, assumed: true };
}

/** Eccentric anomaly for mean anomaly M (rad) and eccentricity e (Newton's method). */
export function solveKepler(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 30; k++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return E;
}

/** Mean anomaly (rad) at Julian date `jd`; `known` is false when the archive gives no transit time. */
export function meanAnomaly(p: ExoPlanet, host: ExoHost, jd: number): { M: number; known: boolean } {
  const P = periodDays(p, host) ?? 365.25;
  const e = Math.min(p.e ?? 0, 0.99);
  const w = (p.w ?? 90) * DEG;
  if (p.tc !== undefined) {
    // At mid-transit the planet is between its star and us: true anomaly 90° − ω.
    const nu = Math.PI / 2 - w;
    const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2));
    const Mt = E - e * Math.sin(E);
    return { M: Mt + (TWO_PI * (jd - p.tc)) / P, known: true };
  }
  return { M: (TWO_PI * (jd - 2451545.0)) / P, known: false };
}

/**
 * Planet position relative to its star, AU, in the sky frame of the star:
 * x = north, y = east, z = towards the Sun (observer).
 */
export function orbitPositionSky(p: ExoPlanet, host: ExoHost, jd: number, out = new Vector3()): Vector3 {
  const a = semiMajorAxisAU(p, host) ?? 1;
  const e = Math.min(p.e ?? 0, 0.99);
  const E = solveKepler(meanAnomaly(p, host, jd).M % TWO_PI, e);
  return orbitPointSky(p, a, e, E, out);
}

function orbitPointSky(p: ExoPlanet, a: number, e: number, E: number, out: Vector3): Vector3 {
  const r = a * (1 - e * Math.cos(E));
  const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
  const u = nu + (p.w ?? 90) * DEG;
  const i = inclinationDeg(p).deg * DEG;
  return out.set(r * Math.cos(u), r * Math.sin(u) * Math.cos(i), r * Math.sin(u) * Math.sin(i));
}

/** Unit normal of a planet's orbital plane, sky frame (node towards north, as assumed). */
export function orbitNormalSky(p: ExoPlanet, out = new Vector3()): Vector3 {
  const i = inclinationDeg(p).deg * DEG;
  return out.set(0, -Math.sin(i), Math.cos(i));
}

/** The full orbit as `n` points (sky frame, AU), evenly spaced in eccentric anomaly. */
export function orbitPathSky(p: ExoPlanet, host: ExoHost, n = 256): Float32Array {
  const a = semiMajorAxisAU(p, host) ?? 1;
  const e = Math.min(p.e ?? 0, 0.99);
  const out = new Float32Array(n * 3);
  const v = new Vector3();
  for (let k = 0; k < n; k++) {
    orbitPointSky(p, a, e, (TWO_PI * k) / n, v);
    out[k * 3] = v.x;
    out[k * 3 + 1] = v.y;
    out[k * 3 + 2] = v.z;
  }
  return out;
}

/**
 * Sky-frame axes of a star (north, east, towards the observer) as unit
 * vectors in J2000 ecliptic axes, the frame the camera works in.
 */
export function skyBasisEcliptic(ra: number, dec: number): { north: Vector3; east: Vector3; toSun: Vector3 } {
  const n = raDecToEquatorial(ra, dec, 1, new Vector3());
  const pole = new Vector3(0, 0, 1);
  const north = pole.addScaledVector(n, -n.z).normalize();
  if (north.lengthSq() < 0.5) north.set(1, 0, 0); // at a celestial pole
  const east = new Vector3().crossVectors(north, n).normalize();
  const toSun = n.clone().negate();
  return {
    north: north.applyMatrix3(EQJ_TO_ECL),
    east: east.applyMatrix3(EQJ_TO_ECL),
    toSun: toSun.applyMatrix3(EQJ_TO_ECL),
  };
}

/** Rough planet class for colour and the info panel. */
export function planetClass(p: ExoPlanet): string {
  const R = p.R ?? (p.M !== undefined ? massToRadius(p.M) : undefined);
  if (R === undefined) return 'Exoplanet';
  if (R < 1.25) return 'Rocky planet (Earth-size)';
  if (R < 2) return 'Super-Earth';
  if (R < 4) return 'Sub-Neptune';
  if (R < 8) return 'Neptune-like planet';
  return (p.T ?? 0) > 1000 ? 'Hot Jupiter' : 'Gas giant';
}

/** Very rough radius (R⊕) from mass (M⊕) when only the mass is known. */
export function massToRadius(M: number): number {
  if (M < 2) return Math.pow(M, 0.28);
  if (M < 130) return Math.min(0.81 * Math.pow(M, 0.59), 14);
  return 12;
}

/** Planet radius (m), measured or estimated. */
export function planetRadiusM(p: ExoPlanet): number {
  return (p.R ?? (p.M !== undefined ? massToRadius(p.M) : 1)) * EARTH_RADIUS_M;
}

/** sRGB colour for a planet by size and temperature. */
export function planetColor(p: ExoPlanet): [number, number, number] {
  const R = p.R ?? (p.M !== undefined ? massToRadius(p.M) : 1);
  const T = p.T ?? 300;
  if (T > 1500) return [1.0, 0.55, 0.3];
  if (R < 2) return T > 400 ? [0.75, 0.55, 0.45] : T < 200 ? [0.8, 0.85, 0.9] : [0.55, 0.65, 0.75];
  if (R < 6) return [0.55, 0.75, 0.95];
  return T > 700 ? [0.9, 0.7, 0.5] : [0.85, 0.78, 0.62];
}

const GREEK: Record<string, string> = {
  alf: 'Alpha',
  bet: 'Beta',
  gam: 'Gamma',
  del: 'Delta',
  eps: 'Epsilon',
  zet: 'Zeta',
  eta: 'Eta',
  tet: 'Theta',
  iot: 'Iota',
  kap: 'Kappa',
  lam: 'Lambda',
  mu: 'Mu',
  nu: 'Nu',
  ksi: 'Xi',
  omi: 'Omicron',
  pi: 'Pi',
  rho: 'Rho',
  sig: 'Sigma',
  tau: 'Tau',
  ups: 'Upsilon',
  phi: 'Phi',
  chi: 'Chi',
  psi: 'Psi',
  ome: 'Omega',
};

/** Genitive Latin constellation names, by IAU abbreviation. */
const GENITIVE: Record<string, string> = {
  And: 'Andromedae',
  Ant: 'Antliae',
  Aps: 'Apodis',
  Aqr: 'Aquarii',
  Aql: 'Aquilae',
  Ara: 'Arae',
  Ari: 'Arietis',
  Aur: 'Aurigae',
  Boo: 'Boötis',
  Cae: 'Caeli',
  Cam: 'Camelopardalis',
  Cnc: 'Cancri',
  CVn: 'Canum Venaticorum',
  CMa: 'Canis Majoris',
  CMi: 'Canis Minoris',
  Cap: 'Capricorni',
  Car: 'Carinae',
  Cas: 'Cassiopeiae',
  Cen: 'Centauri',
  Cep: 'Cephei',
  Cet: 'Ceti',
  Cha: 'Chamaeleontis',
  Cir: 'Circini',
  Col: 'Columbae',
  Com: 'Comae Berenices',
  CrA: 'Coronae Australis',
  CrB: 'Coronae Borealis',
  Crv: 'Corvi',
  Crt: 'Crateris',
  Cru: 'Crucis',
  Cyg: 'Cygni',
  Del: 'Delphini',
  Dor: 'Doradus',
  Dra: 'Draconis',
  Equ: 'Equulei',
  Eri: 'Eridani',
  For: 'Fornacis',
  Gem: 'Geminorum',
  Gru: 'Gruis',
  Her: 'Herculis',
  Hor: 'Horologii',
  Hya: 'Hydrae',
  Hyi: 'Hydri',
  Ind: 'Indi',
  Lac: 'Lacertae',
  Leo: 'Leonis',
  LMi: 'Leonis Minoris',
  Lep: 'Leporis',
  Lib: 'Librae',
  Lup: 'Lupi',
  Lyn: 'Lyncis',
  Lyr: 'Lyrae',
  Men: 'Mensae',
  Mic: 'Microscopii',
  Mon: 'Monocerotis',
  Mus: 'Muscae',
  Nor: 'Normae',
  Oct: 'Octantis',
  Oph: 'Ophiuchi',
  Ori: 'Orionis',
  Pav: 'Pavonis',
  Peg: 'Pegasi',
  Per: 'Persei',
  Phe: 'Phoenicis',
  Pic: 'Pictoris',
  Psc: 'Piscium',
  PsA: 'Piscis Austrini',
  Pup: 'Puppis',
  Pyx: 'Pyxidis',
  Ret: 'Reticuli',
  Sge: 'Sagittae',
  Sgr: 'Sagittarii',
  Sco: 'Scorpii',
  Scl: 'Sculptoris',
  Sct: 'Scuti',
  Ser: 'Serpentis',
  Sex: 'Sextantis',
  Tau: 'Tauri',
  Tel: 'Telescopii',
  Tri: 'Trianguli',
  TrA: 'Trianguli Australis',
  Tuc: 'Tucanae',
  UMa: 'Ursae Majoris',
  UMi: 'Ursae Minoris',
  Vel: 'Velorum',
  Vir: 'Virginis',
  Vol: 'Volantis',
  Vul: 'Vulpeculae',
};

/**
 * Other names people type for a host: "eps Eri" → "Epsilon Eridani",
 * "Proxima Cen" → "Proxima Centauri" and "Proxima".
 */
export function hostAliases(name: string): string[] {
  const m = /^(.+?)\s+([A-Z][A-Za-z]{2})(\s+[A-Z])?$/.exec(name);
  if (!m || !GENITIVE[m[2]]) return [];
  const base = m[1];
  const comp = m[3] ?? '';
  const words = base.split(/\s+/);
  const first = GREEK[words[0].replace(/\d+$/, '').toLowerCase()];
  const full = [
    first ? first + words[0].slice(words[0].replace(/\d+$/, '').length) : words[0],
    ...words.slice(1),
  ];
  const out = [`${full.join(' ')} ${GENITIVE[m[2]]}${comp}`];
  if (/^[A-Z][a-z]{3,}$/.test(base)) out.push(base + comp); // "Proxima"
  return out;
}

/** Search aliases for a planet: its letter appended to each host alias ("Proxima b"). */
export function planetAliases(host: ExoHost, p: ExoPlanet): string[] {
  const letter = planetLetter(host, p);
  if (letter === p.n) return [];
  return hostAliases(host.n).map((a) => `${a} ${letter}`);
}

/** Target ids: "exo:TRAPPIST-1" (the system) and "exo:TRAPPIST-1/e" (a planet). */
export function exoHostId(host: ExoHost): string {
  return `exo:${host.n}`;
}

export function exoPlanetId(host: ExoHost, p: ExoPlanet): string {
  return `exo:${host.n}/${planetLetter(host, p)}`;
}
