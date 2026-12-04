// Builds public/data/exoplanets.json from the NASA Exoplanet Archive's
// Planetary Systems Composite Parameters table (pscomppars), queried at build
// time through its TAP service. The archive's data are free to use with the
// acknowledgement in CREDITS.md.
//
//   {
//     v: 1, updated: "2026-12-03",
//     hosts: [{
//       n: "TRAPPIST-1",       host name
//       i: 1234 | -1,          index into stars.bin when the host is in the star catalogue
//       ra, dec,               J2000 degrees
//       d,                     distance (pc)
//       t, r, m,               effective temperature (K), radius (R☉), mass (M☉)  (null if unknown)
//       s, v,                  spectral type, V magnitude
//       p: [{ n: "TRAPPIST-1 b", dm: "Transit", y: 2016, f: "La Silla Observatory",
//             P, a, e, inc, w, tc,       period (d), semi-major axis (AU), eccentricity,
//                                        inclination (°), argument of periastron (°), transit time (JD)
//             R, M, mp, T, S }]          radius (R⊕), mass (M⊕), mass provenance, equilibrium T (K),
//                                        insolation (S⊕); absent keys are unknown
//     }]
//   }
//
// The archive is refreshed weekly, so the download is cached per ISO week; if
// the archive is down, the newest cached copy is used, and with none the app
// simply has no exoplanets.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CACHE, download, log, parseCsv, warn, writeOut } from './lib/util.mjs';

const TAP = 'https://exoplanetarchive.ipac.caltech.edu/TAP/sync';
const COLUMNS = [
  'pl_name',
  'hostname',
  'hip_name',
  'discoverymethod',
  'disc_year',
  'disc_facility',
  'pl_orbper',
  'pl_orbsmax',
  'pl_orbeccen',
  'pl_orbincl',
  'pl_orblper',
  'pl_tranmid',
  'pl_rade',
  'pl_bmasse',
  'pl_bmassprov',
  'pl_eqt',
  'pl_insol',
  'ra',
  'dec',
  'sy_dist',
  'st_teff',
  'st_rad',
  'st_mass',
  'st_spectype',
  'sy_vmag',
];
const QUERY = `select ${COLUMNS.join(',')} from pscomppars`;
/** A host is the catalogue star within this angle (arcsec)… */
const MATCH_ARCSEC = 20;
/** …and this distance ratio. */
const MATCH_DIST_RATIO = 1.35;
const LY_PER_PC = 3.261563777;

function isoWeek(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-w${String(w).padStart(2, '0')}`;
}

const num = (s) => {
  if (s === undefined || s === '') return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : null;
};

const round = (x, digits) => (x === null ? null : Number(x.toPrecision(digits)));

/** Drops null / undefined / '' values so the JSON stays small. */
function compact(o) {
  for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined || o[k] === '') delete o[k];
  return o;
}

/**
 * Groups archive rows into host systems (rows as objects keyed by column
 * name). `findStar(host)` returns the star-catalogue index or −1.
 */
export function buildSystems(rows, findStar = () => -1) {
  const hosts = new Map();
  for (const r of rows) {
    const name = r.hostname?.trim();
    const ra = num(r.ra);
    const dec = num(r.dec);
    const d = num(r.sy_dist);
    if (!name || ra === null || dec === null || d === null || !(d > 0)) continue;
    let h = hosts.get(name);
    if (!h) {
      h = compact({
        n: name,
        hip: r.hip_name?.trim() || null,
        ra: round(ra, 9),
        dec: round(dec, 9),
        d: round(d, 6),
        t: round(num(r.st_teff), 4),
        r: round(num(r.st_rad), 4),
        m: round(num(r.st_mass), 4),
        s: r.st_spectype?.trim() || null,
        v: round(num(r.sy_vmag), 4),
        p: [],
      });
      hosts.set(name, h);
    } else {
      // Fill in star properties a later row has and the first did not.
      const fill = { t: round(num(r.st_teff), 4), r: round(num(r.st_rad), 4), m: round(num(r.st_mass), 4) };
      for (const [k, x] of Object.entries(fill)) if (h[k] === undefined && x !== null) h[k] = x;
      if (h.s === undefined && r.st_spectype?.trim()) h.s = r.st_spectype.trim();
    }
    h.p.push(
      compact({
        n: r.pl_name.trim(),
        dm: r.discoverymethod?.trim() || null,
        y: num(r.disc_year),
        f: r.disc_facility?.trim() || null,
        P: round(num(r.pl_orbper), 9),
        a: round(num(r.pl_orbsmax), 6),
        e: round(num(r.pl_orbeccen), 4),
        inc: round(num(r.pl_orbincl), 5),
        w: round(num(r.pl_orblper), 5),
        tc: num(r.pl_tranmid),
        R: round(num(r.pl_rade), 4),
        M: round(num(r.pl_bmasse), 5),
        mp: r.pl_bmassprov?.trim() || null,
        T: round(num(r.pl_eqt), 4),
        S: round(num(r.pl_insol), 4),
      }),
    );
  }
  const out = [...hosts.values()];
  for (const h of out) {
    h.i = findStar(h);
    delete h.hip;
    // Inner planets first.
    h.p.sort((x, y) => (x.a ?? x.P ?? Infinity) - (y.a ?? y.P ?? Infinity));
  }
  out.sort((a, b) => a.d - b.d);
  return out;
}

/** Index of catalogue stars by declination band, for positional host matching. */
export function starMatcher(stars, hipIndex) {
  const bands = new Map();
  stars.forEach((s, i) => {
    if (s.isSun) return;
    const k = Math.floor(s.dec);
    if (!bands.has(k)) bands.set(k, []);
    bands.get(k).push(i);
  });
  const D = Math.PI / 180;
  return (host) => {
    const hip = /^HIP\s*(\d+)/i.exec(host.hip ?? '')?.[1];
    if (hip && hipIndex.has(Number(hip))) return hipIndex.get(Number(hip));
    let best = -1;
    let bestSep = MATCH_ARCSEC;
    const distLy = host.d * LY_PER_PC;
    for (let k = Math.floor(host.dec) - 1; k <= Math.floor(host.dec) + 1; k++) {
      for (const i of bands.get(k) ?? []) {
        const s = stars[i];
        const cosSep =
          Math.sin(host.dec * D) * Math.sin(s.dec * D) +
          Math.cos(host.dec * D) * Math.cos(s.dec * D) * Math.cos((host.ra - s.ra) * D);
        const sep = (Math.acos(Math.min(1, cosSep)) / D) * 3600;
        const ratio = s.distLy > distLy ? s.distLy / distLy : distLy / s.distLy;
        if (sep < bestSep && ratio < MATCH_DIST_RATIO) {
          bestSep = sep;
          best = i;
        }
      }
    }
    return best;
  };
}

async function newestCached() {
  try {
    const files = (await readdir(CACHE)).filter((f) => /^nasa-exoplanets-.*\.csv$/.test(f)).sort();
    return files.length ? join(CACHE, files[files.length - 1]) : null;
  } catch {
    return null;
  }
}

/**
 * @param stars the star catalogue as built (ra/dec degrees, distLy, isSun)
 * @param hipIndex Hipparcos number → index in stars.bin
 */
export async function buildExoplanets(stars, hipIndex) {
  const url = `${TAP}?query=${encodeURIComponent(QUERY)}&format=csv`;
  let path;
  try {
    path = await download(url, { name: `nasa-exoplanets-${isoWeek()}.csv`, timeoutMs: 180_000 });
  } catch (e) {
    path = await newestCached();
    warn(
      `Exoplanets (NASA Exoplanet Archive): download failed (${e.message})${path ? ' — using an older cached copy' : ''}`,
    );
  }
  if (!path) return false;
  const text = await readFile(path, 'utf8');
  if (!text.startsWith('pl_name,')) {
    warn('Exoplanets: the archive answered with something other than the expected CSV');
    return false;
  }
  const rows = parseCsv(text);
  const hosts = buildSystems(rows, starMatcher(stars, hipIndex));
  const planets = hosts.reduce((n, h) => n + h.p.length, 0);
  if (planets < 1000) warn(`Exoplanets: only ${planets} planets in the archive answer`);
  const updated = /nasa-exoplanets-(.*)\.csv$/.exec(path)?.[1] ?? '';
  await writeOut('data/exoplanets.json', JSON.stringify({ v: 1, updated, hosts }));
  const matched = hosts.filter((h) => h.i >= 0).length;
  log(`exoplanets: ${planets} planets around ${hosts.length} stars (${matched} in the star catalogue)`);
  return true;
}
