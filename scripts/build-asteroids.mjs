// Builds public/data/asteroids.bin from the JPL Small-Body Database (SBDB)
// Query API: the N intrinsically brightest asteroids (sorted by absolute
// magnitude H) with their osculating heliocentric ecliptic J2000 elements.
//
// asteroids.bin layout (little-endian):
//   header: char[4] "SFAS", u32 version, u32 count, f64 epochJd
//   per asteroid (8 × f32): a (AU), e, i (rad), Ω (rad), ω (rad),
//                           M at epochJd (rad), n (rad/day), H
import { readFile } from 'node:fs/promises';
import { tryDownload, log, warn, writeOut } from './lib/util.mjs';

const COUNT = 40_000;
const EPOCH_JD = 2461200.5; // common SBDB epoch (2026-Jun-24); all M are propagated to it
const GAUSS_K_DEG = 0.9856076686; // mean motion (deg/day) at a = 1 AU
const DEG = Math.PI / 180;

const CLASS_CODE = {
  MBA: 0,
  IMB: 1,
  OMB: 2,
  MCA: 3,
  TJN: 4,
  CEN: 5,
  TNO: 6,
  APO: 7,
  ATE: 8,
  AMO: 9,
  IEO: 10,
  HYA: 11,
  AST: 12,
  PAA: 13,
};

export async function buildAsteroids() {
  const url =
    'https://ssd-api.jpl.nasa.gov/sbdb_query.api?' +
    new URLSearchParams({
      fields: 'a,e,i,om,w,ma,epoch,H,class',
      'sb-kind': 'a',
      sort: 'H',
      limit: String(COUNT),
      // Without full-prec the API rounds elements to ~4 significant digits.
      'full-prec': '1',
      'sb-cdata': JSON.stringify({ AND: ['H|LT|16', 'e|LT|1'] }),
    });
  const file = await tryDownload(url, 'Asteroids (JPL SBDB)', {
    name: `sbdb-brightest-${COUNT}-full-prec.json`,
    timeoutMs: 300_000,
  });
  if (!file) return false;
  let json;
  try {
    json = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    warn(`Asteroids (JPL SBDB): bad response (${e.message})`);
    return false;
  }
  const idx = Object.fromEntries(json.fields.map((f, i) => [f, i]));
  const rows = json.data.filter((r) => Number.isFinite(Number(r[idx.a])) && Number(r[idx.a]) > 0);
  const n = rows.length;
  const buf = Buffer.alloc(24 + n * 32);
  buf.write('SFAS', 0, 'ascii');
  buf.writeUInt32LE(1, 4);
  buf.writeUInt32LE(n, 8);
  buf.writeDoubleLE(EPOCH_JD, 16);
  let o = 24;
  const classes = {};
  for (const r of rows) {
    const a = Number(r[idx.a]);
    const nDeg = GAUSS_K_DEG / Math.pow(a, 1.5);
    const M = (Number(r[idx.ma]) + nDeg * (EPOCH_JD - Number(r[idx.epoch]))) % 360;
    const vals = [
      a,
      Number(r[idx.e]),
      Number(r[idx.i]) * DEG,
      Number(r[idx.om]) * DEG,
      Number(r[idx.w]) * DEG,
      M * DEG,
      nDeg * DEG,
      Number(r[idx.H]),
    ];
    for (const v of vals) {
      buf.writeFloatLE(v, o);
      o += 4;
    }
    const c = r[idx.class];
    classes[c] = (classes[c] ?? 0) + 1;
  }
  await writeOut('data/asteroids.bin', buf);
  log(`asteroids: ${n} (${(buf.length / 1e6).toFixed(2)} MB)`, JSON.stringify(classes));
  return true;
}

export { CLASS_CODE };

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildAsteroids();
}
