// Builds public/data/stars.bin + public/data/stars.json from the HYG v4.1 catalogue
// (CC BY-SA 4.0, https://github.com/astronexus/HYG-Database).
//
// stars.bin layout (little-endian):
//   header: char[4] "SFST", u32 version, u32 count, u32 stride
//   per star (stride 20 bytes, sorted by apparent magnitude, brightest first):
//     f32 x, f32 y, f32 z   galactic cartesian, light-years, relative to the Sun
//     f32 absMag            absolute V magnitude
//     u8 r, u8 g, u8 b      sRGB colour from B−V
//     u8 flags              bit0 = the Sun, bit1 = has a proper name
import { readFile } from 'node:fs/promises';
import { Rotation_EQJ_GAL } from 'astronomy-engine';
import { tryDownload, log, writeOut } from './lib/util.mjs';

const HYG_URL = 'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv';
const LY_PER_PC = 3.261563777;
const STRIDE = 20;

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
      isSun,
    });
  }
  stars.sort((a, b) => a.mag - b.mag);
  const selected = stars.slice(0, maxCount);

  const buf = Buffer.alloc(16 + selected.length * STRIDE);
  buf.write('SFST', 0, 'ascii');
  buf.writeUInt32LE(1, 4);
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
    buf.writeUInt8((s.isSun ? 1 : 0) | (s.proper ? 2 : 0), o + 19);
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
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildStars();
}
