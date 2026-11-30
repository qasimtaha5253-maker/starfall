// Builds public/data/moons.json from JPL's "Planetary Satellite Mean Elements"
// (https://ssd.jpl.nasa.gov/sats/elem/). Elements are referred to each moon's
// local Laplace plane (pole RA/Dec given, ICRF), the planet's equator, or the
// J2000 ecliptic, at epoch 2000-01-01.5 TDB, with apsidal and nodal precession
// periods.
import { readFile } from 'node:fs/promises';
import { tryDownload, log, warn, writeOut } from './lib/util.mjs';

/** App body id → JPL satellite name. (The Moon and Galilean moons use astronomy-engine.) */
const WANTED = {
  phobos: 'Phobos',
  deimos: 'Deimos',
  mimas: 'Mimas',
  enceladus: 'Enceladus',
  tethys: 'Tethys',
  dione: 'Dione',
  rhea: 'Rhea',
  titan: 'Titan',
  iapetus: 'Iapetus',
  miranda: 'Miranda',
  ariel: 'Ariel',
  umbriel: 'Umbriel',
  titania: 'Titania',
  oberon: 'Oberon',
  triton: 'Triton',
  charon: 'Charon',
};

const decode = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim();

/**
 * Parses JPL's mean-elements HTML table into { [bodyId]: elements }.
 * Missing values ('', '-') become null. Returns the moons that were not found too.
 */
export function parseMoonElements(html) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => decode(c[1])),
  );
  // Columns: ID, Planet, Satellite, Code, Ephemeris, Frame, Epoch, a(km), e, ω, M, i, node,
  //          P(days), Papsis(yr), Pnode(yr), R.A., Dec., Tilt, Ref.
  const moons = {};
  const missing = [];
  for (const [id, name] of Object.entries(WANTED)) {
    const r = rows.find((c) => c.length >= 19 && c[2] === name);
    if (!r) {
      missing.push(name);
      continue;
    }
    const num = (i) => {
      const v = r[i];
      if (v === undefined || v === '' || v === '-') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    moons[id] = {
      name,
      planet: r[1],
      // 'laplace' (pole RA/Dec given), 'equatorial' (parent's equator) or 'ecliptic'
      frame: r[5].toLowerCase(),
      epoch: r[6],
      a: num(7),
      e: num(8),
      w: num(9),
      M: num(10),
      i: num(11),
      node: num(12),
      P: num(13),
      Papsis: num(14),
      Pnode: num(15),
      poleRa: num(16),
      poleDec: num(17),
      tilt: num(18),
    };
  }
  return { moons, missing };
}

export async function buildMoons() {
  const file = await tryDownload('https://ssd.jpl.nasa.gov/sats/elem/', 'Moon elements (JPL)', {
    name: 'jpl-sat-elem.html',
  });
  if (!file) return false;
  const { moons, missing } = parseMoonElements(await readFile(file, 'utf8'));
  for (const name of missing) warn(`Moon elements (JPL): ${name} not found`);
  if (Object.keys(moons).length === 0) {
    warn('Moon elements (JPL): table not parsed');
    return false;
  }
  await writeOut('data/moons.json', JSON.stringify(moons, null, 1));
  log(`moons: ${Object.keys(moons).length} with JPL mean elements`);
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildMoons();
}
