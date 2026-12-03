// Builds public/data/stars.bin + public/data/stars.json from the HYG v4.1 catalogue
// (CC BY-SA 4.0, https://github.com/astronexus/HYG-Database).
//
// stars.bin layout (little-endian):
//   header: char[4] "SFST", u32 version (2), u32 count, u32 stride
//   per star (stride 32 bytes, sorted by apparent magnitude, brightest first):
//     f32 x, f32 y, f32 z     galactic cartesian, light-years, relative to the Sun (epoch J2000)
//     f32 absMag              absolute V magnitude
//     u8 r, u8 g, u8 b        sRGB colour from B−V
//     u8 flags                bit0 = the Sun, bit1 = has a proper name, bit2 = radial velocity known
//     f32 vx, f32 vy, f32 vz  space velocity relative to the Sun, galactic, light-years per year
//                             (HYG: from proper motion + radial velocity; tangential only when no RV)
//
// Plus public/data/stars-gaia.bin: Gaia DR3 proper motions and radial velocities
// for the Hipparcos stars (ESA/Gaia/DPAC, CC BY-NC 3.0 IGO), kept in a file of
// their own so each dataset keeps its own licence; the app combines them at
// load time (see src/data/starMotion.ts):
//   header: char[4] "SFGM", u32 version (1), u32 count, u32 stride (16)
//   per row: u32 star index (into stars.bin), f32 pmra* (mas/yr, μα·cosδ), f32 pmdec (mas/yr),
//            f32 radial velocity (km/s); NaN = keep the HYG value
import { readFile, unlink } from 'node:fs/promises';
import { Rotation_EQJ_GAL } from 'astronomy-engine';
import { download, tryDownload, log, warn, writeOut } from './lib/util.mjs';

const HYG_URL = 'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv';
const GAIA_TAP = 'https://gea.esac.esa.int/tap-server/tap/sync';
const LY_PER_PC = 3.261563777;
const STRIDE = 32;
/** Brighter than this (Gaia G), Gaia saturates: keep the Hipparcos proper motion. */
const GAIA_PM_MIN_G = 5;
/** Hipparcos numbers run to 120 404; the archive answers ~10 000 per query well inside its time limit. */
const HIP_MAX = 120_404;
const HIP_CHUNK = 10_000;
/** The main Hipparcos numbering ends here; the few higher numbers are sparse extra entries. */
const HIP_DENSE_MAX = 118_218;

const GREEK = {
  Alp: 'α',
  Bet: 'β',
  Gam: 'γ',
  Del: 'δ',
  Eps: 'ε',
  Zet: 'ζ',
  Eta: 'η',
  The: 'θ',
  Iot: 'ι',
  Kap: 'κ',
  Lam: 'λ',
  Mu: 'μ',
  Nu: 'ν',
  Xi: 'ξ',
  Omi: 'ο',
  Pi: 'π',
  Rho: 'ρ',
  Sig: 'σ',
  Tau: 'τ',
  Ups: 'υ',
  Phi: 'φ',
  Chi: 'χ',
  Psi: 'ψ',
  Ome: 'ω',
};

/** Minimal RFC-4180 CSV line parser (quotes, escaped quotes). */
export function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** B−V → sRGB (Ballesteros temperature + Tanner Helland blackbody fit), 0..255. */
export function bvToRgb255(bv) {
  const b = Math.min(Math.max(Number.isFinite(bv) ? bv : 0.6, -0.4), 2.0);
  const t = (4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62))) / 100;
  let r, g, bl;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    bl = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    bl = 255;
  }
  const c = (x) => Math.round(Math.min(Math.max(x, 0), 255));
  return [c(r), c(g), c(bl)];
}

function designation(bayer, flam, con) {
  if (bayer) {
    const m = /^([A-Za-z]+)(-?\d*)$/.exec(bayer);
    const g = m ? (GREEK[m[1]] ?? m[1]) + (m[2] ? m[2].replace('-', '') : '') : bayer;
    return `${g} ${con}`;
  }
  if (flam) return `${flam} ${con}`;
  return '';
}

export async function buildStars({ maxCount = 120_000 } = {}) {
  const csvPath = await tryDownload(HYG_URL, 'Stars (HYG v4.1)', { name: 'hygdata_v41.csv' });
  if (!csvPath) return false;
  const text = await readFile(csvPath, 'utf8');
  const lines = text.split(/\r?\n/);
  const header = parseCsvLine(lines[0]);
  const col = Object.fromEntries(header.map((h, i) => [h, i]));
  const rot = Rotation_EQJ_GAL().rot; // x' = Σ rot[j][i] v_j

  const stars = [];
  for (let li = 1; li < lines.length; li++) {
    const line = lines[li];
    if (!line) continue;
    const f = parseCsvLine(line);
    const dist = Number(f[col.dist]);
    const mag = Number(f[col.mag]);
    const id = Number(f[col.id]);
    if (!Number.isFinite(mag) || !Number.isFinite(dist)) continue;
    if (dist >= 100000) continue; // HYG marks unknown parallax as 100000 pc
    const isSun = id === 0;
    const x = Number(f[col.x]);
    const y = Number(f[col.y]);
    const z = Number(f[col.z]);
    const gx = rot[0][0] * x + rot[1][0] * y + rot[2][0] * z;
    const gy = rot[0][1] * x + rot[1][1] * y + rot[2][1] * z;
    const gz = rot[0][2] * x + rot[1][2] * y + rot[2][2] * z;
    const vx = Number(f[col.vx]) || 0;
    const vy = Number(f[col.vy]) || 0;
    const vz = Number(f[col.vz]) || 0;
    const gvx = rot[0][0] * vx + rot[1][0] * vy + rot[2][0] * vz;
    const gvy = rot[0][1] * vx + rot[1][1] * vy + rot[2][1] * vz;
    const gvz = rot[0][2] * vx + rot[1][2] * vy + rot[2][2] * vz;
    stars.push({
      id,
      hip: f[col.hip] || null,
      proper: f[col.proper] || '',
      desig: designation(f[col.bayer], f[col.flam], f[col.con]),
      con: f[col.con] || '',
      ra: Number(f[col.ra]) * 15,
      dec: Number(f[col.dec]),
      distLy: dist * LY_PER_PC,
      mag: isSun ? -26.74 : mag,
      absmag: Number(f[col.absmag]),
      spect: f[col.spect] || '',
      ci: Number(f[col.ci]),
      g: isSun ? [0, 0, 0] : [gx * LY_PER_PC, gy * LY_PER_PC, gz * LY_PER_PC],
      v: isSun ? [0, 0, 0] : [gvx * LY_PER_PC, gvy * LY_PER_PC, gvz * LY_PER_PC],
      hasRv: Number(f[col.rv]) !== 0,
      isSun,
    });
  }
  stars.sort((a, b) => a.mag - b.mag);
  const selected = stars.slice(0, maxCount);

  const buf = Buffer.alloc(16 + selected.length * STRIDE);
  buf.write('SFST', 0, 'ascii');
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(selected.length, 8);
  buf.writeUInt32LE(STRIDE, 12);
  const names = [];
  selected.forEach((s, i) => {
    const o = 16 + i * STRIDE;
    buf.writeFloatLE(s.g[0], o);
    buf.writeFloatLE(s.g[1], o + 4);
    buf.writeFloatLE(s.g[2], o + 8);
    buf.writeFloatLE(s.absmag, o + 12);
    const [r, g, b] = bvToRgb255(s.ci);
    buf.writeUInt8(r, o + 16);
    buf.writeUInt8(g, o + 17);
    buf.writeUInt8(b, o + 18);
    buf.writeUInt8((s.isSun ? 1 : 0) | (s.proper ? 2 : 0) | (s.hasRv ? 4 : 0), o + 19);
    buf.writeFloatLE(s.v[0], o + 20);
    buf.writeFloatLE(s.v[1], o + 24);
    buf.writeFloatLE(s.v[2], o + 28);
    if (s.proper || (s.desig && s.mag < 3.5)) {
      names.push({
        i,
        n: s.proper || s.desig,
        d: s.desig,
        con: s.con,
        m: Math.round(s.mag * 100) / 100,
        M: Math.round(s.absmag * 100) / 100,
        s: s.spect,
        ly: Math.round(s.distLy * 100) / 100,
        ra: Math.round(s.ra * 1e5) / 1e5,
        dec: Math.round(s.dec * 1e5) / 1e5,
        hip: s.hip,
      });
    }
  });
  await writeOut('data/stars.bin', buf);
  await writeOut('data/stars.json', JSON.stringify(names));
  log(`stars: ${selected.length} stars (${(buf.length / 1e6).toFixed(2)} MB), ${names.length} named`);
  await buildGaiaMotion(selected);
}

/** Parses the CSV answer of one Gaia query; null if it is an error or was cut short. */
export function parseGaiaChunk(text, lo, hi) {
  if (!text.startsWith('hip,')) return null;
  const rows = [];
  const lines = text.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = lines[i].split(',');
    if (f.length < 5) return null;
    const num = (v) => (v === '' ? NaN : Number(v));
    rows.push({ hip: Number(f[0]), rv: num(f[1]), pmra: num(f[2]), pmdec: num(f[3]), g: num(f[4]) });
  }
  // A query that hit the archive's time limit ends early: the last rows are missing.
  // (Over the main numbering there are ~0.84 matches per HIP number, so a gap of
  // 400 numbers at the end, or half the rows missing, means a cut-short answer.)
  const denseHi = Math.min(hi, HIP_DENSE_MAX);
  if (lo < denseHi) {
    const last = rows.length ? rows[rows.length - 1].hip : lo;
    if (rows.length < (denseHi - lo) * 0.5 || last < denseHi - 400) return null;
  }
  return rows;
}

async function gaiaChunk(lo, hi) {
  const query =
    'SELECT h.original_ext_source_id AS hip, g.radial_velocity AS rv, g.pmra, g.pmdec, ' +
    'g.phot_g_mean_mag AS gmag FROM gaiadr3.hipparcos2_best_neighbour AS h ' +
    'JOIN gaiadr3.gaia_source AS g ON g.source_id = h.source_id ' +
    `WHERE h.original_ext_source_id BETWEEN ${lo} AND ${hi} ORDER BY hip`;
  const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: query });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const file = await download(`${GAIA_TAP}#hip-${lo}-${hi}`, {
        name: `gaia-dr3-hip-${lo}-${hi}.csv`,
        timeoutMs: 180_000,
        init: { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      });
      const rows = parseGaiaChunk(await readFile(file, 'utf8'), lo, hi);
      if (rows) return rows;
      await unlink(file); // incomplete answer: never cache it
    } catch (e) {
      if (attempt === 1) warn(`Gaia DR3 HIP ${lo}–${hi}: ${e.message}`);
    }
  }
  return null;
}

/**
 * Gaia DR3 proper motions and radial velocities for the Hipparcos stars in
 * the catalogue (stars-gaia.bin). Missing chunks just leave those stars on
 * their HYG values.
 */
async function buildGaiaMotion(selected) {
  const index = new Map();
  selected.forEach((s, i) => s.hip && index.set(Number(s.hip), i));
  const ranges = [];
  for (let lo = 1; lo <= HIP_MAX; lo += HIP_CHUNK) ranges.push([lo, Math.min(lo + HIP_CHUNK - 1, HIP_MAX)]);
  const results = [];
  for (let i = 0; i < ranges.length; i += 4) {
    results.push(...(await Promise.all(ranges.slice(i, i + 4).map(([lo, hi]) => gaiaChunk(lo, hi)))));
  }
  const got = results.filter(Boolean).length;
  if (got === 0) {
    warn('Gaia DR3 star motions: archive unavailable — using HYG proper motions and radial velocities only');
    return;
  }
  const out = [];
  for (const rows of results) {
    if (!rows) continue;
    for (const r of rows) {
      const i = index.get(r.hip);
      if (i === undefined || selected[i].isSun) continue;
      const pmOk = Number.isFinite(r.pmra) && Number.isFinite(r.pmdec) && r.g >= GAIA_PM_MIN_G;
      const rvOk = Number.isFinite(r.rv);
      if (!pmOk && !rvOk) continue;
      out.push([i, pmOk ? r.pmra : NaN, pmOk ? r.pmdec : NaN, rvOk ? r.rv : NaN]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  const buf = Buffer.alloc(16 + out.length * 16);
  buf.write('SFGM', 0, 'ascii');
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(out.length, 8);
  buf.writeUInt32LE(16, 12);
  out.forEach(([i, pmra, pmdec, rv], k) => {
    const o = 16 + k * 16;
    buf.writeUInt32LE(i, o);
    buf.writeFloatLE(pmra, o + 4);
    buf.writeFloatLE(pmdec, o + 8);
    buf.writeFloatLE(rv, o + 12);
  });
  await writeOut('data/stars-gaia.bin', buf);
  const rv = out.filter((r) => Number.isFinite(r[3])).length;
  log(
    `stars: Gaia DR3 motions for ${out.length} stars (${rv} radial velocities), ${got}/${ranges.length} chunks`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildStars();
}
