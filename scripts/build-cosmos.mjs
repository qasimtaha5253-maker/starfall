// Builds the observable-universe data:
//
//   public/data/cosmos-2mrs.bin   2MASS Redshift Survey (Huchra et al. 2012, ApJS 199, 26):
//                                 ~44k galaxies, whole sky outside the Galactic plane, z ≲ 0.1.
//                                 Sources, in order: HEASARC (TWOMASSRSC, TDAT), CDS VizieR
//                                 (J/ApJS/199/26). Parsed from the files' own field lists.
//   public/data/cosmos-sdss.bin   A spread-out subset of SDSS spectroscopic galaxies (SkyServer
//                                 SQL, DR18 then DR17), z ≲ 0.6, northern cap.
//   public/textures/sky/cmb.jpg   Planck CMB temperature map (ESA and the Planck Collaboration,
//                                 CC BY-SA 3.0 IGO), Mollweide → equirectangular, galactic.
//
// Positions: comoving distance (flat ΛCDM, H0 = 70, Ωm = 0.3) along the J2000 direction,
// Sun-centred galactic axes, in billions of light-years. Each galaxy is 4 float32:
// x, y, z (Gly) and w = log10 of its luminosity relative to an L* galaxy (0 if unknown).
//
// Every source is optional: when one is down the app falls back (procedural cosmic web, a
// procedural CMB) and says so in the console, and the build carries on.
import { gunzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { tryDownload, log, warn, writeOut, parseCsvLine } from './lib/util.mjs';
import { parseVizierTsv } from './build-galaxies.mjs';

const C_KMS = 299_792.458;
const H0 = 70;
const OMEGA_M = 0.3;
const LY_PER_MPC = 3.261563777e6;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// cosmology & frames
// ---------------------------------------------------------------------------

const Z_TABLE_MAX = 2;
const Z_TABLE_N = 4000;
let zTable = null;

/** Comoving distance (Mpc) for redshift z, flat ΛCDM (table + linear interpolation). */
export function comovingDistanceMpc(z) {
  if (!(z > 0)) return 0;
  if (!zTable) {
    zTable = new Float64Array(Z_TABLE_N + 1);
    const dz = Z_TABLE_MAX / Z_TABLE_N;
    const f = (x) => 1 / Math.sqrt(OMEGA_M * (1 + x) ** 3 + (1 - OMEGA_M));
    for (let i = 1; i <= Z_TABLE_N; i++) {
      const a = (i - 1) * dz;
      // Simpson on each step
      zTable[i] = zTable[i - 1] + (dz / 6) * (f(a) + 4 * f(a + dz / 2) + f(a + dz));
    }
  }
  const x = Math.min(z, Z_TABLE_MAX) / (Z_TABLE_MAX / Z_TABLE_N);
  const i = Math.min(Math.floor(x), Z_TABLE_N - 1);
  const t = x - i;
  return (C_KMS / H0) * (zTable[i] * (1 - t) + zTable[i + 1] * t);
}

/** ICRS (J2000) → Galactic rotation (Hipparcos definition). */
const EQ_TO_GAL = [
  [-0.0548755604162154, -0.873437090234885, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.746982244497219],
  [-0.8676661490190047, -0.1980763734312015, 0.455983776175067],
];

/** RA/Dec (deg) → galactic unit vector [x → Galactic centre, y → l = 90°, z → north pole]. */
export function raDecToGalactic(ra, dec) {
  const ca = Math.cos(ra * DEG);
  const sa = Math.sin(ra * DEG);
  const cd = Math.cos(dec * DEG);
  const e = [cd * ca, cd * sa, Math.sin(dec * DEG)];
  return EQ_TO_GAL.map((r) => r[0] * e[0] + r[1] * e[1] + r[2] * e[2]);
}

/** Sexagesimal "hh mm ss.s" / "hh:mm:ss.s" (hours) or "±dd mm ss" (deg), or decimal degrees. */
export function angle(str, hours) {
  const s = String(str ?? '').trim();
  if (!s) return NaN;
  const parts = s.split(/[\s:]+/);
  if (parts.length >= 2) {
    const neg = parts[0].startsWith('-');
    const v = Math.abs(Number(parts[0])) + Number(parts[1]) / 60 + Number(parts[2] ?? 0) / 3600;
    return (neg ? -v : v) * (hours ? 15 : 1);
  }
  return Number(s);
}

function pickField(fields, ...patterns) {
  for (const p of patterns) {
    const i = fields.findIndex((f) => p.test(f));
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * Turns catalogue rows into packed galaxies. `get(row, i)` reads field i.
 * Redshift columns holding km/s (median > 5) are treated as cz.
 */
export function packGalaxies(fields, rows, get = (r, i) => r[i]) {
  const iRa = pickField(fields, /^_?ra(j2000)?(_?deg)?$/i);
  const iDec = pickField(fields, /^_?de(c|j2000)(_?deg)?$/i);
  const iCz = pickField(
    fields,
    /^(cz|v|vel|velocity|v_?helio|vhelio|radial_velocity|helio_velocity|cz_helio)$/i,
  );
  const iZ = pickField(fields, /^(z|redshift|zsp|z_?helio)$/i);
  const iK = pickField(
    fields,
    /^(k_?c_?mag|kcmag|k_mag|kmag|ks_?mag|mag_?k|k_?tc|k)$/i,
    /^ks?_?(c|tc|tot|iso|ext|20)?_?mag/i,
    /^k.*mag/i,
    /mag.*_ks?$/i,
  );
  if (iRa < 0 || iDec < 0 || (iCz < 0 && iZ < 0)) {
    throw new Error(`unexpected columns: ${fields.join(', ')}`);
  }
  let zIsKms = iZ >= 0 && iCz < 0;
  if (zIsKms) {
    const sample = rows
      .slice(0, 2000)
      .map((r) => Number(get(r, iZ)))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    zIsKms = sample.length > 0 && sample[sample.length >> 1] > 5;
  }
  const out = new Float32Array(rows.length * 4);
  let n = 0;
  for (const r of rows) {
    const ra = angle(get(r, iRa), /\d\s+\d|:/.test(String(get(r, iRa))));
    const dec = angle(get(r, iDec), false);
    let z;
    if (iCz >= 0) z = Number(get(r, iCz)) / C_KMS;
    else z = zIsKms ? Number(get(r, iZ)) / C_KMS : Number(get(r, iZ));
    // Local velocities (Virgo infall etc.) make tiny cz meaningless; > z 1.5 is outside these surveys.
    if (!Number.isFinite(ra) || !Number.isFinite(dec) || !(z > 0.0015) || z > 1.5) continue;
    const dMpc = comovingDistanceMpc(z);
    const gly = (dMpc * LY_PER_MPC) / 1e9;
    const g = raDecToGalactic(ra, dec);
    let w = 0;
    if (iK >= 0) {
      const k = Number(get(r, iK));
      if (Number.isFinite(k) && k > 0) {
        const dL = dMpc * (1 + z) * 1e6; // pc
        const absK = k - 5 * Math.log10(dL / 10);
        w = -0.4 * (absK + 24.2); // relative to an L* galaxy (M_K ≈ −24.2)
      }
    }
    out[n * 4] = g[0] * gly;
    out[n * 4 + 1] = g[1] * gly;
    out[n * 4 + 2] = g[2] * gly;
    out[n * 4 + 3] = Math.max(-3, Math.min(2, w));
    n++;
  }
  return out.slice(0, n * 4);
}

// ---------------------------------------------------------------------------
// parsers
// ---------------------------------------------------------------------------

/** HEASARC TDAT: header with field[...] declarations and line[1] (column order), then <DATA>…<END>. */
export function parseTdat(text) {
  const declared = [];
  let order = null;
  const rows = [];
  let inData = false;
  for (const line of text.split(/\r?\n/)) {
    if (!inData) {
      const ord = /^\s*line\[1\]\s*=\s*(.+?)\s*$/.exec(line);
      if (ord) order = ord[1].split(/\s+/);
      const f = /^\s*field\[([^\]]+)\]/.exec(line);
      if (f) declared.push(f[1]);
      if (/^\s*<DATA>/i.test(line)) inData = true;
      continue;
    }
    if (/^\s*<END>/i.test(line)) break;
    if (!line.trim()) continue;
    rows.push(line.split('|').map((s) => s.trim()));
  }
  return { fields: order ?? declared, rows };
}

/** SkyServer CSV (optional "#Table1" line, then a header). */
export function parseSkyServerCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (lines.length === 0) return { fields: [], rows: [] };
  const fields = parseCsvLine(lines[0]).map((s) => s.trim());
  return { fields, rows: lines.slice(1).map((l) => parseCsvLine(l)) };
}

// ---------------------------------------------------------------------------
// Mollweide → equirectangular (CMB map)
// ---------------------------------------------------------------------------

/** Bounding box of the map's ellipse: where the middle row / column differ from the corner background. */
export function findEllipse(px, w, h, ch) {
  const at = (x, y) => (y * w + x) * ch;
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const bg = [0, 1, 2].map((c) => corners.reduce((s, i) => s + px[i + c], 0) / 4);
  const differs = (i) =>
    Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) > 40;
  const cy = h >> 1;
  const cx = w >> 1;
  let x0 = 0;
  while (x0 < w - 1 && !differs(at(x0, cy))) x0++;
  let x1 = w - 1;
  while (x1 > 0 && !differs(at(x1, cy))) x1--;
  let y0 = 0;
  while (y0 < h - 1 && !differs(at(cx, y0))) y0++;
  let y1 = h - 1;
  while (y1 > 0 && !differs(at(cx, y1))) y1--;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, a: (x1 - x0 + 1) / 2, b: (y1 - y0 + 1) / 2 };
}

/**
 * Resamples a Mollweide all-sky map (galactic longitude 0 at the centre,
 * increasing to the left) to equirectangular: column → l from −180° (left)
 * to +180°, row → b from +90° (top) to −90°.
 */
export function mollweideToEquirect(px, w, h, ch, ellipse, outW, outH) {
  const out = new Uint8Array(outW * outH * 3);
  for (let j = 0; j < outH; j++) {
    const b = (90 - ((j + 0.5) / outH) * 180) * DEG;
    // 2θ + sin 2θ = π sin b (Newton)
    let t = b;
    const target = Math.PI * Math.sin(b);
    for (let k = 0; k < 20; k++) {
      const f = 2 * t + Math.sin(2 * t) - target;
      const d = 2 + 2 * Math.cos(2 * t);
      if (Math.abs(d) < 1e-9) break;
      t -= f / d;
    }
    const cosT = Math.cos(t);
    const yN = Math.sin(t); // y / √2 in [−1, 1]
    for (let i = 0; i < outW; i++) {
      const l = (((i + 0.5) / outW) * 360 - 180) * DEG;
      const xN = (l * cosT) / Math.PI; // x / (2√2), x = (2√2/π) λ cos θ
      // Sample a hair inside the ellipse: its tips (the poles) blend into the background.
      const sx = Math.min(w - 1.001, Math.max(0, ellipse.cx - xN * (ellipse.a - 1.5)));
      const sy = Math.min(h - 1.001, Math.max(0, ellipse.cy - yN * (ellipse.b - 1.5)));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let c = 0; c < 3; c++) {
        const p = (yy, xx) => px[(yy * w + xx) * ch + c];
        const v =
          p(y0, x0) * (1 - fx) * (1 - fy) +
          p(y0, x0 + 1) * fx * (1 - fy) +
          p(y0 + 1, x0) * (1 - fx) * fy +
          p(y0 + 1, x0 + 1) * fx * fy;
        out[(j * outW + i) * 3 + c] = Math.round(v);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// sources
// ---------------------------------------------------------------------------

const HEASARC_2MRS = 'https://heasarc.gsfc.nasa.gov/FTP/heasarc/dbase/tdat_files/heasarc_twomassrsc.tdat.gz';
const VIZIER_2MRS =
  'https://vizier.cds.unistra.fr/viz-bin/asu-tsv?-source=J/ApJS/199/26/table3&-out.all&-oc.form=dec&-out.max=unlimited';
const SDSS_SQL =
  "SELECT TOP 120000 ra, dec, z FROM SpecObj WHERE class = 'GALAXY' AND zWarning = 0 AND z > 0.01 AND z < 0.6 AND (specObjID % 29) = 0";
const SKYSERVER = (dr) =>
  `https://skyserver.sdss.org/${dr}/SkyServerWS/SearchTools/SqlSearch?format=csv&cmd=${encodeURIComponent(SDSS_SQL)}`;
const PLANCK_CMB =
  'https://media.esa.int/legacy/web/images/esa_multimedia/images/2013/03/planck_cmb/12583930-4-eng-GB/Planck_CMB.jpg';

async function build2mrs() {
  // Few retries: a source that hangs should not hold up the deploy for long.
  const tdat = await tryDownload(HEASARC_2MRS, '2MRS (HEASARC)', {
    name: 'heasarc_twomassrsc.tdat.gz',
    retries: 1,
  });
  if (tdat) {
    try {
      const { fields, rows } = parseTdat(gunzipSync(await readFile(tdat)).toString('utf8'));
      const packed = packGalaxies(fields, rows);
      if (packed.length / 4 > 30_000) return { packed, source: 'HEASARC TWOMASSRSC', fields };
      warn(`2MRS (HEASARC): only ${packed.length / 4} galaxies parsed`);
    } catch (e) {
      warn(`2MRS (HEASARC): ${e.message}`);
    }
  }
  const tsv = await tryDownload(VIZIER_2MRS, '2MRS (VizieR)', { name: 'vizier-2mrs-table3.tsv', retries: 1 });
  if (tsv) {
    try {
      const [t] = parseVizierTsv(await readFile(tsv, 'utf8')).filter((x) => x.rows.length > 1000);
      if (!t) throw new Error('no table in response');
      const packed = packGalaxies(t.columns, t.rows, (r, i) => r[t.columns[i]]);
      if (packed.length / 4 > 30_000)
        return { packed, source: 'CDS VizieR J/ApJS/199/26', fields: t.columns };
      warn(`2MRS (VizieR): only ${packed.length / 4} galaxies parsed`);
    } catch (e) {
      warn(`2MRS (VizieR): ${e.message}`);
    }
  }
  return null;
}

async function buildSdss() {
  for (const dr of ['dr18', 'dr17']) {
    const csv = await tryDownload(SKYSERVER(dr), `SDSS ${dr.toUpperCase()} (SkyServer)`, {
      name: `sdss-${dr}-galaxies.csv`,
      timeoutMs: 120_000,
      retries: 0,
    });
    if (!csv) continue;
    try {
      const { fields, rows } = parseSkyServerCsv(await readFile(csv, 'utf8'));
      const packed = packGalaxies(fields, rows);
      if (packed.length / 4 > 5_000) return { packed, source: `SDSS ${dr.toUpperCase()} SkyServer` };
      warn(`SDSS ${dr}: only ${packed.length / 4} galaxies parsed`);
    } catch (e) {
      warn(`SDSS ${dr}: ${e.message}`);
    }
  }
  return null;
}

async function buildCmb() {
  const jpg = await tryDownload(PLANCK_CMB, 'Planck CMB map (ESA)', {
    name: 'esa-planck-cmb-2013.jpg',
    retries: 1,
  });
  if (!jpg) return null;
  const { data, info } = await sharp(jpg).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const ellipse = findEllipse(data, info.width, info.height, info.channels);
  if (ellipse.a < info.width * 0.3 || Math.abs(ellipse.a / ellipse.b - 2) > 0.15) {
    throw new Error(`map ellipse not found (${JSON.stringify(ellipse)})`);
  }
  const W = 2048;
  const H = 1024;
  const eq = mollweideToEquirect(data, info.width, info.height, info.channels, ellipse, W, H);
  const out = await sharp(Buffer.from(eq), { raw: { width: W, height: H, channels: 3 } })
    .jpeg({ quality: 86, mozjpeg: true })
    .toBuffer();
  await writeOut('textures/sky/cmb.jpg', out);
  return { source: 'ESA/Planck 2013 (Mollweide → equirectangular)', size: `${W}x${H}` };
}

export async function buildCosmos() {
  const result = {};
  const twoMrs = await build2mrs();
  if (twoMrs) {
    await writeOut('data/cosmos-2mrs.bin', Buffer.from(twoMrs.packed.buffer));
    let bright = 0;
    for (let i = 3; i < twoMrs.packed.length; i += 4) if (twoMrs.packed[i] !== 0) bright++;
    result.twoMrs = {
      count: twoMrs.packed.length / 4,
      source: twoMrs.source,
      withLuminosity: bright,
      fields: twoMrs.fields,
    };
    log('2MRS', result.twoMrs.count, 'galaxies from', twoMrs.source);
  } else warn('2MRS unavailable: the nearby universe uses the procedural cosmic web');
  const sdss = await buildSdss();
  if (sdss) {
    await writeOut('data/cosmos-sdss.bin', Buffer.from(sdss.packed.buffer));
    result.sdss = { count: sdss.packed.length / 4, source: sdss.source };
    log('SDSS', result.sdss.count, 'galaxies from', sdss.source);
  } else warn('SDSS unavailable: skipped (the procedural cosmic web covers it)');
  try {
    result.cmb = await buildCmb();
    if (!result.cmb) warn('Planck CMB map unavailable: the app draws a procedural CMB');
  } catch (e) {
    warn(`Planck CMB map: ${e.message}`);
  }
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(await buildCosmos());
}
