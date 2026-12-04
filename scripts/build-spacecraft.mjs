// Builds public/data/spacecraft.json: trajectories for deep-space craft from
// JPL Horizons and two-line element sets (TLEs) for Earth orbiters from
// CelesTrak.
//
//   {
//     v: 1, updated: "2026-12-04",
//     tle: [{ id: "iss", norad: 25544, name: "ISS (ZARYA)", l1, l2 }],
//     craft: [{
//       id: "voyager-1",
//       segs: [{                consecutive time spans
//         c: "sun" | "earth",   centre of the vectors (heliocentric or geocentric)
//         t: [...],             TDB days since J2000.0
//         p: [x, y, z, ...],    km, J2000 ecliptic axes
//         v: [vx, vy, vz, ...]  km/s
//       }]
//     }]
//   }
//
// The app interpolates between samples with cubic Hermite splines (position +
// velocity), so samples are thinned here to the fewest that reproduce every
// Horizons vector within a small tolerance.
//
// Planet flybys: the app draws the planets from astronomy-engine, which near
// Uranus and Neptune can be ~100 000 km from JPL's DE441 positions — more than
// Voyager 2's closest approach to Neptune. Around each flyby the trajectory is
// therefore shifted by (app planet − JPL planet), fading in over a few days,
// so the craft passes the drawn planet as it passed the real one.
//
// Horizons data are U.S. Government work (public domain); CelesTrak's element
// sets are free to use with credit. Both are credited in CREDITS.md.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AstroTime, Body, HelioVector, RotateVector, Rotation_EQJ_ECL } from 'astronomy-engine';
import { CACHE, download, ensureDir, log, warn, writeOut } from './lib/util.mjs';

const HORIZONS = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const CELESTRAK = 'https://celestrak.org/NORAD/elements/gp.php';
const J2000 = 2451545.0;
const KM_PER_AU = 149_597_870.7;

/** Earth orbiters propagated in the app with SGP4 (satellite.js). */
export const TLE_CRAFT = [
  { id: 'iss', norad: 25544 },
  { id: 'hubble', norad: 20580 },
];

const HORIZONS_BODY = { earth: '399', jupiter: '599', saturn: '699', uranus: '799', neptune: '899' };
const AE_BODY = {
  earth: Body.Earth,
  jupiter: Body.Jupiter,
  saturn: Body.Saturn,
  uranus: Body.Uranus,
  neptune: Body.Neptune,
};

/**
 * Deep-space craft, as consecutive parts with their own centre. Sampling
 * windows are [from, to, step]; "begin"/"end" are the limits of Horizons'
 * ephemeris (looked up each build), "+N" is N days after the start. Samples
 * from all windows of a part are merged before thinning. Flybys (closest
 * approach, UTC) get 5-minute sampling over ±2 days.
 */
export const HORIZONS_CRAFT = [
  {
    id: 'jwst',
    command: '-170',
    parts: [
      {
        centre: 'earth',
        windows: [
          ['begin', '+3', '1 h'],
          ['begin', 'end', '1 d'],
        ],
      },
    ],
  },
  {
    id: 'gaia',
    command: '-139479',
    parts: [
      {
        centre: 'earth',
        windows: [
          ['begin', '+3', '1 h'],
          ['begin', '2025-04-01', '1 d'],
        ],
      },
      // Retired in March 2025 and sent away from L2 into its own orbit around
      // the Sun; kept to 2030 (a century of a drifting, switched-off craft is
      // not worth the download).
      { centre: 'sun', windows: [['2025-04-01', '2031-01-01', '2 d']], tolerance: 1e-6 },
    ],
  },
  {
    id: 'voyager-1',
    command: '-31',
    parts: [
      {
        centre: 'sun',
        windows: [
          ['begin', '+5', '1 h'],
          ['begin', '1990-01-01', '1 d'],
          ['1990-01-01', 'end', '30 d'],
        ],
        flybys: [
          ['jupiter', '1979-03-05T12:05Z'],
          ['saturn', '1980-11-12T23:46Z'],
        ],
      },
    ],
  },
  {
    id: 'voyager-2',
    command: '-32',
    parts: [
      {
        centre: 'sun',
        windows: [
          ['begin', '+5', '1 h'],
          ['begin', '1990-01-01', '1 d'],
          ['1990-01-01', 'end', '30 d'],
        ],
        flybys: [
          ['jupiter', '1979-07-09T22:29Z'],
          ['saturn', '1981-08-26T03:24Z'],
          ['uranus', '1986-01-24T17:59Z'],
          ['neptune', '1989-08-25T03:56Z'],
        ],
      },
    ],
  },
];

const CENTRE_CODE = { sun: '500@10', earth: '500@399' };

const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
const isoToJd = (iso) => Date.parse(iso) / 86_400_000 + 2440587.5;

const MONTHS = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

/** "A.D. 2100-JAN-01 00:00:00.0000" → Julian date (same time scale). */
export function parseHorizonsDate(s) {
  const m = /(\d{4})-([A-Z]{3})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(s);
  if (!m) return null;
  const ms =
    Date.UTC(Number(m[1]), MONTHS[m[2]], Number(m[3]), Number(m[4]), Number(m[5])) + Number(m[6]) * 1000;
  return ms / 86_400_000 + 2440587.5;
}

/**
 * Parses a Horizons API answer (VECTORS, CSV, position + velocity).
 * Returns { rows: [{ jd, p: [x,y,z], v: [vx,vy,vz] }], before, after } where
 * before / after are the ephemeris limits Horizons reports when asked outside them.
 */
export function parseHorizons(json) {
  const r = typeof json?.result === 'string' ? json.result : '';
  const out = { rows: [], before: null, after: null, error: json?.error ?? null };
  const prior = /No ephemeris for target[^\n]*prior to A\.D\. ([^\n]+)/.exec(r);
  if (prior) out.before = parseHorizonsDate(prior[1]);
  const after = /No ephemeris for target[^\n]*after A\.D\. ([^\n]+)/.exec(r);
  if (after) out.after = parseHorizonsDate(after[1]);
  const a = r.indexOf('$$SOE');
  const b = r.indexOf('$$EOE');
  if (a < 0 || b < a) return out;
  for (const line of r.slice(a + 5, b).split('\n')) {
    const f = line.split(',').map((s) => s.trim());
    if (f.length < 8) continue;
    const n = [0, 2, 3, 4, 5, 6, 7].map((i) => Number(f[i]));
    if (n.some((x) => !Number.isFinite(x))) continue;
    out.rows.push({ jd: n[0], p: [n[1], n[2], n[3]], v: [n[4], n[5], n[6]] });
  }
  return out;
}

function horizonsUrl(command, centre, extra) {
  const q = new URLSearchParams({
    format: 'json',
    COMMAND: `'${command}'`,
    EPHEM_TYPE: 'VECTORS',
    CENTER: `'${centre}'`,
    VEC_TABLE: '2',
    REF_PLANE: 'ECLIPTIC',
    REF_SYSTEM: 'ICRF',
    OUT_UNITS: 'KM-S',
    CSV_FORMAT: 'YES',
    VEC_LABELS: 'NO',
    OBJ_DATA: 'NO',
    ...extra,
  });
  return `${HORIZONS}?${q}`;
}

let requestCount = 0;

/** One Horizons request, cached for the month (JWST's predictions change after each manoeuvre). */
async function horizons(command, centre, extra) {
  const url = horizonsUrl(command, centre, extra);
  const key = Object.values(extra)
    .join('_')
    .replace(/[^0-9A-Za-z.]+/g, '-');
  const path = await download(url, {
    name: `horizons-${command}-${centre.replace('@', '-')}-${key}-${monthKey()}.json`,
    timeoutMs: 90_000,
  });
  requestCount++;
  return parseHorizons(JSON.parse(await readFile(path, 'utf8')));
}

/** The span Horizons has vectors for (JD TDB). */
async function ephemerisSpan(command, centre) {
  const early = await horizons(command, centre, {
    START_TIME: "'1957-10-05'",
    STOP_TIME: "'1957-10-06'",
    STEP_SIZE: "'1 d'",
  });
  const late = await horizons(command, centre, {
    START_TIME: "'2299-01-01'",
    STOP_TIME: "'2299-01-02'",
    STEP_SIZE: "'1 d'",
  });
  if (early.before === null || late.after === null) throw new Error(`no ephemeris span for ${command}`);
  // A minute inside the limits.
  return { begin: early.before + 1 / 1440, end: late.after - 1 / 1440 };
}

function resolveDate(s, span) {
  if (s === 'begin') return span.begin;
  if (s === 'end') return span.end;
  if (s.startsWith('+')) return span.begin + Number(s.slice(1));
  return isoToJd(`${s}T00:00:00Z`);
}

async function fetchWindow(command, centre, start, stop, step) {
  if (!(stop > start)) return [];
  const res = await horizons(command, centre, {
    START_TIME: `'JD ${start.toFixed(6)}'`,
    STOP_TIME: `'JD ${stop.toFixed(6)}'`,
    STEP_SIZE: `'${step}'`,
  });
  if (!res.rows.length)
    throw new Error(`Horizons returned no vectors for ${command} (${res.error ?? 'no data'})`);
  return res.rows;
}

// ---------------------------------------------------------------------------
// Interpolation and thinning (mirrored in src/data/spacecraft.ts)
// ---------------------------------------------------------------------------

/**
 * Cubic Hermite interpolation of one coordinate. Times in days, velocities in
 * units per day.
 */
export function hermite1(t0, p0, v0, t1, p1, v1, t) {
  const h = t1 - t0;
  const s = (t - t0) / h;
  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * v0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * h * v1
  );
}

/**
 * Greedy thinning: from each kept sample, jump to the farthest sample whose
 * Hermite segment reproduces every skipped sample within `tol(r)` km.
 * `t` days, `p` km (flat xyz), `v` km/s (flat xyz). Returns kept indices.
 */
export function thinSamples(t, p, v, tol) {
  const n = t.length;
  if (n <= 2) return [...Array(n).keys()];
  const S = 86_400;
  const fits = (i, j) => {
    for (let k = i + 1; k < j; k++) {
      let e2 = 0;
      for (let c = 0; c < 3; c++) {
        const x = hermite1(t[i], p[3 * i + c], v[3 * i + c] * S, t[j], p[3 * j + c], v[3 * j + c] * S, t[k]);
        e2 += (x - p[3 * k + c]) ** 2;
      }
      const r = Math.hypot(p[3 * k], p[3 * k + 1], p[3 * k + 2]);
      if (e2 > tol(r) ** 2) return false;
    }
    return true;
  };
  const keep = [0];
  let i = 0;
  while (i < n - 1) {
    // Grow the jump geometrically, then bisect back to the last span that fits.
    let good = i + 1;
    let step = 1;
    while (good + step < n && fits(i, good + step)) {
      good += step;
      step *= 2;
    }
    let lo = good;
    let hi = Math.min(n - 1, good + step);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (fits(i, mid)) lo = mid;
      else hi = mid;
    }
    if (hi !== lo && fits(i, hi)) lo = hi;
    keep.push(lo);
    i = lo;
  }
  return keep;
}

/** Weight of a flyby correction: 1 within ±3 days of closest approach, 0 beyond ±8. */
export function flybyWeight(dt) {
  const x = Math.abs(dt);
  if (x <= 3) return { w: 1, dw: 0 };
  if (x >= 8) return { w: 0, dw: 0 };
  const s = (x - 3) / 5;
  return { w: 1 - s * s * (3 - 2 * s), dw: (-Math.sign(dt) * 6 * s * (1 - s)) / 5 };
}

/** App (astronomy-engine) heliocentric ecliptic position of a planet, km. */
function appPlanetKm(name, jdTdb) {
  const time = AstroTime.FromTerrestrialTime(jdTdb - J2000);
  const v = RotateVector(Rotation_EQJ_ECL(), HelioVector(AE_BODY[name], time));
  return [v.x * KM_PER_AU, v.y * KM_PER_AU, v.z * KM_PER_AU];
}

/** App planet velocity (km/s) by central difference. */
function appPlanetVelocity(name, jdTdb) {
  const h = 60 / 86_400;
  const a = appPlanetKm(name, jdTdb - h);
  const b = appPlanetKm(name, jdTdb + h);
  return a.map((x, k) => (b[k] - x) / 120);
}

const STEP_DAYS = { m: 1 / 1440, h: 1 / 24, d: 1 };
const stepDays = (step) => {
  const m = /^(\d+)\s*([mhd])$/.exec(step);
  return m ? Number(m[1]) * STEP_DAYS[m[2]] : null;
};

/**
 * Lines the heliocentric rows up with the app's planets around a close pass
 * (or Earth at the start of the part). Within ±8 days the position becomes
 *   helio + w(t) · D(t),   D = (app planet + planet-centred vector) − helio,
 * using Horizons' planet-centred vectors, which carry the real flyby geometry
 * (its heliocentric vectors near Neptune disagree with them by ~5 000 km).
 * `grids` are the [start, stop, step] windows the rows were sampled on, so the
 * planet-centred requests land on exactly the same times.
 */
async function alignToPlanet(command, rows, grids, body, jdClose) {
  const lo = jdClose - 8;
  const hi = jdClose + 8;
  const rel = new Map();
  for (const [s, e, step] of grids) {
    const d = stepDays(step);
    if (!d) continue;
    const a = s + Math.ceil((Math.max(lo, s) - s) / d - 1e-9) * d;
    const b = s + Math.floor((Math.min(hi, e) - s) / d + 1e-9) * d;
    if (b < a) continue;
    const res = await horizons(command, `500@${HORIZONS_BODY[body]}`, {
      START_TIME: `'JD ${a.toFixed(6)}'`,
      STOP_TIME: `'JD ${b.toFixed(6)}'`,
      STEP_SIZE: `'${step}'`,
    });
    for (const r of res.rows) rel.set(r.jd.toFixed(6), r);
  }
  // D (and its rate) where the planet-centred vector is known.
  const known = [];
  for (const row of rows) {
    if (row.jd < lo || row.jd > hi) continue;
    const r = rel.get(row.jd.toFixed(6));
    if (!r) continue;
    const ap = appPlanetKm(body, row.jd);
    const av = appPlanetVelocity(body, row.jd);
    known.push({
      jd: row.jd,
      D: [0, 1, 2].map((k) => ap[k] + r.p[k] - row.p[k]),
      Dv: [0, 1, 2].map((k) => av[k] + r.v[k] - row.v[k]),
    });
  }
  if (!known.length) throw new Error(`no planet-centred vectors near ${body}`);
  let j = 0;
  for (const row of rows) {
    const { w, dw } = flybyWeight(row.jd - jdClose);
    if (w === 0 && dw === 0) continue;
    // D at this time (linear between known times; it changes slowly).
    while (j < known.length - 1 && known[j + 1].jd <= row.jd) j++;
    const k0 = known[j];
    const k1 = known[Math.min(j + 1, known.length - 1)];
    const f = k1.jd > k0.jd ? Math.min(1, Math.max(0, (row.jd - k0.jd) / (k1.jd - k0.jd))) : 0;
    for (let c = 0; c < 3; c++) {
      const D = k0.D[c] + (k1.D[c] - k0.D[c]) * f;
      const Dv = k0.Dv[c] + (k1.Dv[c] - k0.Dv[c]) * f;
      row.p[c] += w * D;
      row.v[c] += w * Dv + (dw * D) / 86_400;
    }
  }
}

/** One part of a craft's trajectory: fetched, lined up with the app's planets and thinned. */
async function buildPart(command, part, span) {
  const centre = CENTRE_CODE[part.centre];
  const windows = part.windows.map(([a, b, step]) => [resolveDate(a, span), resolveDate(b, span), step]);
  const from = Math.min(...windows.map((w) => w[0]));
  const to = Math.max(...windows.map((w) => w[1]));
  const flybys = (part.flybys ?? []).map(([body, iso]) => ({ body, jd: isoToJd(iso) }));
  for (const f of flybys) windows.push([f.jd - 2, f.jd + 2, '5 m']);

  const byTime = new Map();
  const grids = [];
  for (const [a, b, step] of windows) {
    const s = Math.max(a, from, span.begin);
    const e = Math.min(b, to, span.end);
    grids.push([s, e, step]);
    for (const row of await fetchWindow(command, centre, s, e, step)) byTime.set(row.jd.toFixed(6), row);
  }
  const rows = [...byTime.values()].sort((x, y) => x.jd - y.jd);

  // Heliocentric parts start at Earth (launch, or leaving Earth's neighbourhood)
  // and pass planets: line them up with the app's own planet positions.
  if (part.centre === 'sun') {
    await alignToPlanet(command, rows, grids, 'earth', rows[0].jd);
    for (const f of flybys) await alignToPlanet(command, rows, grids, f.body, f.jd);
  }

  const t = rows.map((r) => r.jd - J2000);
  const p = rows.flatMap((r) => r.p);
  const v = rows.flatMap((r) => r.v);
  // Thinning tolerance (km): relative to the distance from the centre.
  const rel = part.tolerance ?? (part.centre === 'earth' ? 3e-6 : 1e-8);
  const keep = thinSamples(t, p, v, (r) => Math.max(5, rel * r));
  return {
    c: part.centre,
    t: keep.map((i) => Math.round(t[i] * 1e6) / 1e6),
    p: keep.flatMap((i) => [0, 1, 2].map((c) => Math.round(p[3 * i + c]))),
    v: keep.flatMap((i) => [0, 1, 2].map((c) => Math.round(v[3 * i + c] * 1e5) / 1e5)),
    samples: rows.length,
  };
}

async function buildCraft(cfg) {
  const span = await ephemerisSpan(cfg.command, CENTRE_CODE[cfg.parts[0].centre]);
  const segs = [];
  for (const part of cfg.parts) segs.push(await buildPart(cfg.command, part, span));
  const samples = segs.reduce((n, s) => n + s.samples, 0);
  for (const s of segs) delete s.samples;
  return { id: cfg.id, segs, samples };
}

// ---------------------------------------------------------------------------
// TLEs
// ---------------------------------------------------------------------------

/** Parses a 3-line TLE answer. */
export function parseTle(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const i = lines.findIndex((l) => l.startsWith('1 '));
  if (i < 0 || !lines[i + 1]?.startsWith('2 ')) return null;
  return { name: i > 0 ? lines[i - 1].trim() : '', l1: lines[i], l2: lines[i + 1] };
}

async function fetchTle({ id, norad }) {
  try {
    const path = await download(`${CELESTRAK}?CATNR=${norad}&FORMAT=TLE`, {
      name: `celestrak-${norad}-${dayKey()}.tle`,
      timeoutMs: 30_000,
    });
    const tle = parseTle(await readFile(path, 'utf8'));
    if (!tle) throw new Error('unexpected answer');
    return { id, norad, ...tle };
  } catch (e) {
    warn(`Spacecraft (CelesTrak ${norad}): ${e.message}`);
    return null;
  }
}

// ---------------------------------------------------------------------------

/** Last good result per craft, so a Horizons outage keeps the previous build's trajectory. */
const lastGood = (id) => join(CACHE, `spacecraft-${id}.json`);

export async function buildSpacecraft() {
  await ensureDir(CACHE);
  const tle = (await Promise.all(TLE_CRAFT.map(fetchTle))).filter(Boolean);
  const craft = [];
  for (const cfg of HORIZONS_CRAFT) {
    try {
      const c = await buildCraft(cfg);
      const kept = c.segs.reduce((n, seg) => n + seg.t.length, 0);
      log(`spacecraft: ${cfg.id} — ${kept} of ${c.samples} Horizons vectors kept`);
      delete c.samples;
      await writeFile(lastGood(cfg.id), JSON.stringify(c));
      craft.push(c);
    } catch (e) {
      try {
        craft.push(JSON.parse(await readFile(lastGood(cfg.id), 'utf8')));
        warn(`Spacecraft (JPL Horizons ${cfg.id}): ${e.message} — using the previous trajectory`);
      } catch {
        warn(`Spacecraft (JPL Horizons ${cfg.id}): ${e.message} — left out`);
      }
    }
  }
  if (!tle.length && !craft.length) return false;
  await writeOut('data/spacecraft.json', JSON.stringify({ v: 1, updated: dayKey(), tle, craft }));
  log(`spacecraft: ${tle.length} TLEs, ${craft.length} trajectories (${requestCount} Horizons answers)`);
  return true;
}
