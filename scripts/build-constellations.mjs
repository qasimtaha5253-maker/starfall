// Builds public/data/constellations.json: the 88 IAU constellations' stick
// figures, names and official boundaries, from Stellarium's "modern" sky
// culture (text and data CC BY-SA 4.0; boundaries: IAU, Delporte 1930, as
// digitised by Patrick Barbier, epoch B1875).
//
//   {
//     v: 1,
//     constellations: [{ id: "Aql", name: "Aquila", en: "Eagle", lines: [[starIndex, …], …] }],
//     boundaries: [[ra, dec, ra, dec, …], …]   // J2000 degrees, one polyline per edge
//   }
//
// Figure lines are polylines of star indices into stars.bin, so the app draws
// them between the stars wherever those stars have moved to. Boundaries are
// fixed on the sky: precessed from B1875 to J2000 here, with the edges that
// run along a parallel of B1875 declination densified so they stay curved
// (edges along an hour circle are great circles before and after precession,
// so their two end points are exact).
import { readFile } from 'node:fs/promises';
import { AstroTime, Rotation_EQD_EQJ } from 'astronomy-engine';
import { tryDownload, log, warn, writeOut } from './lib/util.mjs';

const SKY_CULTURE_URL =
  'https://raw.githubusercontent.com/Stellarium/stellarium/master/skycultures/modern/index.json';
/** B1875.0 as astronomy-engine's UT day number (as in its own Constellation()). */
const B1875_UT = -45655.74141261017;
/** Longest step (degrees of RA) along a constant-declination edge. */
const PARALLEL_STEP_DEG = 1;

const D = Math.PI / 180;
let rot1875 = null;

/** "22:52:00" → hours / "+34:30:00" → degrees. */
function sexagesimal(s) {
  const sign = s.startsWith('-') ? -1 : 1;
  const [a, b, c] = s.replace(/^[+-]/, '').split(':').map(Number);
  return sign * (a + (b || 0) / 60 + (c || 0) / 3600);
}

/**
 * One boundary edge from Stellarium's list, e.g.
 * "001:002 M+ 22:52:00 +34:30:00 22:52:00 +52:30:00 AND LAC" (B1875, RA hours).
 */
export function parseEdge(line) {
  const f = line.trim().split(/\s+/);
  if (f.length < 8) return null;
  const type = f[1][0]; // M: along an hour circle (constant RA), P: along a parallel (constant Dec)
  const ra1 = sexagesimal(f[2]) * 15;
  const dec1 = sexagesimal(f[3]);
  const ra2 = sexagesimal(f[4]) * 15;
  const dec2 = sexagesimal(f[5]);
  if (![ra1, dec1, ra2, dec2].every(Number.isFinite)) return null;
  return { type, ra1, dec1, ra2, dec2, between: [f[6], f[7]] };
}

/** B1875 mean equatorial RA/Dec (deg) → J2000 RA/Dec (deg). */
export function precessB1875ToJ2000(ra, dec) {
  rot1875 ??= Rotation_EQD_EQJ(new AstroTime(B1875_UT)).rot;
  const v = [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];
  const r = rot1875;
  const x = r[0][0] * v[0] + r[1][0] * v[1] + r[2][0] * v[2];
  const y = r[0][1] * v[0] + r[1][1] * v[1] + r[2][1] * v[2];
  const z = r[0][2] * v[0] + r[1][2] * v[1] + r[2][2] * v[2];
  let a = Math.atan2(y, x) / D;
  if (a < 0) a += 360;
  return [a, Math.asin(Math.max(-1, Math.min(1, z))) / D];
}

/** An edge as a J2000 polyline [ra, dec, ra, dec, …] (degrees). */
export function edgePolyline(e) {
  const pts = [];
  if (e.type === 'P') {
    // Shortest way round in RA (edges never span half the sky).
    let d = e.ra2 - e.ra1;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    const n = Math.max(1, Math.ceil(Math.abs(d) / PARALLEL_STEP_DEG));
    for (let k = 0; k <= n; k++) pts.push(...precessB1875ToJ2000(e.ra1 + (d * k) / n, e.dec1));
  } else {
    pts.push(...precessB1875ToJ2000(e.ra1, e.dec1), ...precessB1875ToJ2000(e.ra2, e.dec2));
  }
  return pts.map((x) => Math.round(x * 1e4) / 1e4);
}

/**
 * Stick figures as star-index polylines: HIP numbers not in the star catalogue
 * split the polyline (no line is drawn to a star we cannot place).
 */
export function figureLines(hipLines, hipIndex) {
  const out = [];
  for (const line of hipLines) {
    let run = [];
    for (const hip of line) {
      const i = hipIndex.get(Number(hip));
      if (i === undefined) {
        if (run.length > 1) out.push(run);
        run = [];
      } else run.push(i);
    }
    if (run.length > 1) out.push(run);
  }
  return out;
}

/** @param {Map<number, number>} hipIndex Hipparcos number → index in stars.bin */
export async function buildConstellations(hipIndex) {
  const path = await tryDownload(SKY_CULTURE_URL, 'Constellations (Stellarium modern sky culture)', {
    name: 'stellarium-modern-index.json',
  });
  if (!path) return false;
  let culture;
  try {
    culture = JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    warn(`Constellations: unreadable sky culture file (${e.message})`);
    return false;
  }
  if (culture.edges_epoch && culture.edges_epoch !== 'B1875')
    warn(`Constellations: boundary epoch ${culture.edges_epoch}, expected B1875`);
  let missing = 0;
  const constellations = (culture.constellations ?? []).map((c) => {
    const id = String(c.id).split(' ').pop();
    const lines = figureLines(c.lines ?? [], hipIndex);
    const want = (c.lines ?? []).flat().length;
    const got = lines.flat().length;
    missing += Math.max(0, want - got);
    return { id, name: c.common_name?.native ?? id, en: c.common_name?.english ?? '', lines };
  });
  const boundaries = [];
  for (const s of culture.edges ?? []) {
    const e = parseEdge(s);
    if (e) boundaries.push(edgePolyline(e));
  }
  if (constellations.length !== 88) warn(`Constellations: ${constellations.length} figures (expected 88)`);
  if (boundaries.length < 700) warn(`Constellations: only ${boundaries.length} boundary edges`);
  await writeOut('data/constellations.json', JSON.stringify({ v: 1, constellations, boundaries }));
  const segs = constellations.reduce((n, c) => n + c.lines.reduce((m, l) => m + l.length - 1, 0), 0);
  log(
    `constellations: ${constellations.length} figures (${segs} lines${missing ? `, ${missing} star refs not in the catalogue` : ''}), ${boundaries.length} boundary edges`,
  );
  return true;
}
