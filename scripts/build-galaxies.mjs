// Builds public/data/galaxies.json and public/data/objects.json.
//
// Galaxy sources, in order of preference:
//   1. CDS VizieR: McConnachie (2012, AJ 144, 4; J/AJ/144/4) for the Local Group
//      and Karachentsev et al. (2013, AJ 145, 101; J/AJ/145/101, the Updated
//      Nearby Galaxy Catalog) for the Local Volume. Parsed generically from
//      VizieR's TSV output and validated.
//   2. If VizieR is unreachable (it currently refuses many cloud networks):
//      the Local Volume Database (Pace 2025, CC0, GitHub release) for
//      positions, distances, luminosities and dwarf structure, joined with
//      OpenNGC (Verga, CC BY-SA 4.0, GitHub) for sizes, position angles,
//      Hubble types and common names of NGC/IC galaxies.
//   3. Last resort: the hand-transcribed placeholder (warning printed).

import { tryDownload, log, warn, writeOut, parseCsv, readText } from './lib/util.mjs';
import { PLACEHOLDER_GALAXIES } from './placeholders/galaxies.mjs';
import { NOTABLE_OBJECTS } from './data-notable-objects.mjs';

const LY_PER_PC = 3.261563777;
const VIZIER = 'https://vizier.cds.unistra.fr/viz-bin/asu-tsv';
const LVDB_VERSION_URL =
  'https://raw.githubusercontent.com/apace7/local_volume_database/main/code/release_version.txt';
const OPENNGC_URL = 'https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/NGC.csv';
const OPENNGC_ADDENDUM_URL =
  'https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/addendum.csv';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** "NGC 253" / "NGC0253" / "M 31" / "M031" → canonical key. */
export function nameKey(name) {
  const s = String(name).toUpperCase().replace(/\s+/g, '');
  const m = /^(NGC|IC|M|UGC|UGCA|ESO|PGC|DDO)0*(\d+)([A-Z]?)$/.exec(s);
  return m ? `${m[1]}${Number(m[2])}${m[3]}` : s;
}

/** Sexagesimal "00:42:44.35" (hours) / "+41:16:08.6" (deg) → degrees. */
function sexa(str, hours) {
  if (!str) return NaN;
  const m = /^([+-]?)(\d+):(\d+):([\d.]+)$/.exec(str.trim());
  if (!m) return Number(str);
  const v = Number(m[2]) + Number(m[3]) / 60 + Number(m[4]) / 3600;
  return (m[1] === '-' ? -v : v) * (hours ? 15 : 1);
}

const dmToMly = (dm) => (Math.pow(10, (dm + 5) / 5) * LY_PER_PC) / 1e6;
/** Physical diameter (kly) of an angular size (arcmin) at distance (Mly). */
const arcminToKly = (arcmin, distMly) => 2 * distMly * 1000 * Math.tan((arcmin / 60 / 2) * DEG);
/** Rough optical diameter from luminosity when no size is catalogued (kly). */
const sizeFromMag = (mv) => Math.pow(10, -0.2 * mv - 2.7) * LY_PER_PC; // kpc → kly

/** Hubble type string → the app's type vocabulary. */
export function mapHubble(h) {
  if (!h) return null;
  const t = h.trim();
  if (/^E/.test(t)) return 'E';
  if (/^S0|^SA0|^SB0|^SAB0/.test(t)) return 'S0';
  if (/^I|m$|^dI/.test(t)) return /^SB|^IB|^SAB/.test(t) ? 'SBm' : 'Irr';
  const stage = (/([abcd]+)/.exec(t.replace(/^S(AB|A|B)?/, '')) ?? [])[1] ?? 'b';
  return (/^SB|^SAB/.test(t) ? 'SB' : 'S') + stage;
}

// ---------------------------------------------------------------------------
// OpenNGC (structure + common names)
// ---------------------------------------------------------------------------

async function loadOpenNgc() {
  const files = [
    await tryDownload(OPENNGC_URL, 'OpenNGC catalogue', { name: 'openngc-NGC.csv' }),
    await tryDownload(OPENNGC_ADDENDUM_URL, 'OpenNGC addendum', { name: 'openngc-addendum.csv' }),
  ].filter(Boolean);
  if (!files.length) return null;
  const byKey = new Map();
  for (const f of files) {
    for (const r of parseCsv(await readText(f), ';')) {
      // Skip duplicate / non-existent designations (e.g. "M102 → Dup of M101").
      if (r.Type === 'Dup' || r.Type === 'NonEx') continue;
      const commons = r['Common names'] ? r['Common names'].split(',').map((x) => x.trim()) : [];
      const rec = {
        name: r.Name,
        type: r.Type,
        ra: sexa(r.RA, true),
        dec: sexa(r.Dec, false),
        majAx: Number(r.MajAx) || null,
        minAx: Number(r.MinAx) || null,
        pa: r.PosAng === '' ? null : Number(r.PosAng),
        vmag: r['V-Mag'] === '' ? null : Number(r['V-Mag']),
        bmag: r['B-Mag'] === '' ? null : Number(r['B-Mag']),
        hubble: r.Hubble || null,
        messier: r.M ? Number(r.M) : null,
        common: commons.find((c) => /Galaxy|Cloud/.test(c)) ?? commons[0] ?? null,
        identifiers: r.Identifiers ? r.Identifiers.split(',').map((s) => s.trim()) : [],
      };
      const put = (k) => {
        const prev = byKey.get(k);
        if (!prev || (!prev.majAx && rec.majAx)) byKey.set(k, rec);
      };
      put(nameKey(r.Name));
      if (rec.messier) put(`M${rec.messier}`);
      for (const id of rec.identifiers) if (/^(UGC|UGCA|ESO|PGC|DDO) ?\d/.test(id)) put(nameKey(id));
    }
  }
  log(`OpenNGC: ${byKey.size} keys`);
  return byKey;
}

// ---------------------------------------------------------------------------
// 1. VizieR (McConnachie 2012 + UNGC)
// ---------------------------------------------------------------------------

/** Splits VizieR asu-tsv output into tables of {columns, units, rows}. */
export function parseVizierTsv(text) {
  const tables = [];
  let cur = null;
  let stage = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#')) {
      const m = /^#Table\s+([^:\s]+)/.exec(line);
      if (m) {
        cur = { name: m[1], columns: [], units: [], rows: [] };
        tables.push(cur);
        stage = 0;
      }
      continue;
    }
    if (line.trim() === '') {
      if (cur && stage === 3) cur = null;
      continue;
    }
    if (!cur) {
      cur = { name: `table${tables.length + 1}`, columns: [], units: [], rows: [] };
      tables.push(cur);
      stage = 0;
    }
    const cells = line.split('\t').map((c) => c.trim());
    if (stage === 0) {
      cur.columns = cells;
      stage = 1;
    } else if (stage === 1) {
      cur.units = cells;
      stage = 2;
    } else if (stage === 2 && /^-+$/.test(cells[0] || '-')) {
      stage = 3;
    } else {
      stage = 3;
      cur.rows.push(Object.fromEntries(cur.columns.map((c, i) => [c, cells[i] ?? ''])));
    }
  }
  return tables;
}

function pick(cols, ...patterns) {
  for (const p of patterns) {
    const c = cols.find((x) => p.test(x));
    if (c) return c;
  }
  return null;
}

/** Maps a VizieR table to normalised galaxy records, or null if it doesn't look like one. */
function vizierRecords(table) {
  const cols = table.columns;
  const unit = (c) => (table.units[cols.indexOf(c)] || '').toLowerCase();
  const cName = pick(cols, /^(Name|Galaxy|Gal)$/i, /name/i);
  const cRa = pick(cols, /^_RAJ2000$/, /^RAJ2000$/);
  const cDe = pick(cols, /^_DEJ2000$/, /^DEJ2000$/);
  const cDist = pick(cols, /^Dist$/i, /^D$/, /^D\(?Mpc\)?$/i);
  const cDm = pick(cols, /^\(m-M\)0?o?$/i, /^DM$/i, /^\(m-M\)/i);
  const cMv = pick(cols, /^MV$/, /^Mv$/, /^M_?V$/);
  const cMb = pick(cols, /^MB$/, /^M_?B$/);
  const cBmag = pick(cols, /^Bmag$/i, /^Btot$/i, /^BT$/i);
  const cDiam = pick(cols, /^a26$/i, /^D25$/i, /^a25$/i, /^Diam/i);
  const cRh = pick(cols, /^rh$/i, /^rhalf$/i, /^r_?h$/i);
  const cPa = pick(cols, /^PA$/i);
  const cEll = pick(cols, /^(e|ell|epsilon|Ellip)$/i);
  const cInc = pick(cols, /^inc$/i, /^i$/);
  const cT = pick(cols, /^TType$/i, /^T$/, /^Type$/i, /^Morph$/i);
  if (!cName || !cRa || !cDe || !(cDist || cDm)) return null;
  const out = [];
  for (const r of table.rows) {
    const ra = Number(r[cRa]);
    const dec = Number(r[cDe]);
    let distMly = NaN;
    if (cDist && r[cDist] !== '') {
      const v = Number(r[cDist]);
      const u = unit(cDist);
      distMly = u.includes('kpc') ? (v * 1e3 * LY_PER_PC) / 1e6 : (v * 1e6 * LY_PER_PC) / 1e6;
    } else if (cDm && r[cDm] !== '') distMly = dmToMly(Number(r[cDm]));
    if (!Number.isFinite(ra) || !Number.isFinite(dec) || !Number.isFinite(distMly) || distMly <= 0) continue;
    const dm = 5 * Math.log10((distMly * 1e6) / LY_PER_PC) - 5;
    let mv = cMv && r[cMv] !== '' ? Number(r[cMv]) : NaN;
    if (!Number.isFinite(mv) && cMb && r[cMb] !== '') mv = Number(r[cMb]) - 0.7;
    if (!Number.isFinite(mv) && cBmag && r[cBmag] !== '') mv = Number(r[cBmag]) - dm - 0.7;
    out.push({
      name: r[cName],
      ra,
      dec,
      distMly,
      mv,
      diamArcmin: cDiam && r[cDiam] !== '' ? Number(r[cDiam]) : null,
      rhArcmin: cRh && r[cRh] !== '' && unit(cRh).includes('arcmin') ? Number(r[cRh]) : null,
      pa: cPa && r[cPa] !== '' ? Number(r[cPa]) : null,
      ba: cEll && r[cEll] !== '' ? 1 - Number(r[cEll]) : null,
      inc: cInc && r[cInc] !== '' ? Number(r[cInc]) : null,
      ttype: cT ? r[cT] : null,
    });
  }
  return out;
}

async function fromVizier(ngc) {
  const params = '&-out.max=unlimited&-out.all&-out.add=_RAJ2000,_DEJ2000&-oc.form=dec';
  const recs = [];
  for (const [src, label] of [
    ['J/AJ/145/101', 'VizieR UNGC (Karachentsev 2013)'],
    ['J/AJ/144/4', 'VizieR McConnachie 2012'],
  ]) {
    const f = await tryDownload(`${VIZIER}?-source=${src}${params}`, label, {
      name: `vizier-${src.replace(/\//g, '_')}.tsv`,
      retries: 1,
    });
    if (!f) return null;
    const text = await readText(f);
    if (/Page unavailable/i.test(text)) {
      warn(`${label}: CDS returned "page unavailable"`);
      return null;
    }
    const tables = parseVizierTsv(text)
      .map((t) => vizierRecords(t))
      .filter(Boolean);
    const best = tables.sort((a, b) => b.length - a.length)[0];
    if (!best || best.length < 50) {
      warn(`${label}: could not parse a galaxy table`);
      return null;
    }
    // McConnachie (second) overrides UNGC entries for Local Group members.
    for (const r of best) {
      const k = nameKey(r.name);
      const i = recs.findIndex((x) => nameKey(x.name) === k);
      if (i >= 0)
        recs[i] = {
          ...recs[i],
          ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && !Number.isNaN(v))),
        };
      else recs.push(r);
    }
  }
  return recs.map((r) => finishRecord(r, ngc, 'VizieR'));
}

// ---------------------------------------------------------------------------
// 2. Local Volume Database (+ OpenNGC)
// ---------------------------------------------------------------------------

/**
 * Display names / Wikipedia titles for objects whose catalogue designation is
 * terse (names only — no physical values are overridden here).
 */
const DISPLAY = {
  'NGC 253': ['Sculptor Galaxy', 'Sculptor_Galaxy'],
  LMC: ['Large Magellanic Cloud', 'Large_Magellanic_Cloud'],
  SMC: ['Small Magellanic Cloud', 'Small_Magellanic_Cloud'],
  'M 32': ['M32', 'Messier_32'],
  'NGC 205': ['M110', 'Messier_110'],
  M101: ['Pinwheel Galaxy', 'Pinwheel_Galaxy'],
  Sagittarius: ['Sagittarius Dwarf Spheroidal', 'Sagittarius_Dwarf_Spheroidal_Galaxy'],
  Sculptor: ['Sculptor Dwarf', 'Sculptor_Dwarf_Galaxy'],
  Fornax: ['Fornax Dwarf', 'Fornax_Dwarf_Spheroidal_Galaxy'],
  Draco: ['Draco Dwarf', 'Draco_Dwarf'],
  'Ursa Minor': ['Ursa Minor Dwarf', 'Ursa_Minor_Dwarf'],
  Carina: ['Carina Dwarf', 'Carina_Dwarf_Spheroidal_Galaxy'],
  Sextans: ['Sextans Dwarf', 'Sextans_Dwarf_Spheroidal_Galaxy'],
  'Leo I': ['Leo I', 'Leo_I_(dwarf_galaxy)'],
  'Leo II': ['Leo II', 'Leo_II_(dwarf_galaxy)'],
  'Leo A': ['Leo A', 'Leo_A'],
};

const HOST_GROUP = {
  mw: 'Milky Way satellite',
  m31: 'Andromeda satellite',
  m_031: 'Andromeda satellite',
  m_033: 'Triangulum satellite',
  m_081: 'M81 Group',
  ngc_0253: 'Sculptor Group',
  ngc_5128: 'Centaurus A Group',
};

async function fromLvdb(ngc) {
  const vfile = await tryDownload(LVDB_VERSION_URL, 'LVDB version', { name: 'lvdb-version.txt' });
  if (!vfile) return null;
  const version = (await readText(vfile)).trim().split(/\s+/)[0];
  const file = await tryDownload(
    `https://github.com/apace7/local_volume_database/releases/download/${version}/comb_all.csv`,
    'Local Volume Database',
    { name: `lvdb-${version}-comb_all.csv` },
  );
  if (!file) return null;
  const rows = parseCsv(await readText(file));
  const recs = [];
  for (const r of rows) {
    if (!(r.table.startsWith('dwarf') || r.table === 'misc')) continue;
    if (r.confirmed_galaxy === '0' || r.confirmed_real === '0') continue;
    if (['MW', 'SMCNOD'].includes(r.name)) continue;
    const dm = Number(r.distance_modulus);
    const ra = Number(r.ra);
    const dec = Number(r.dec);
    if (!Number.isFinite(dm) || !Number.isFinite(ra) || !Number.isFinite(dec)) continue;
    const mApp = r.apparent_magnitude_v === '' ? NaN : Number(r.apparent_magnitude_v);
    recs.push({
      name: r.name,
      ra,
      dec,
      distMly: dmToMly(dm),
      mv: mApp - dm,
      diamArcmin: null,
      rhArcmin: r.rhalf === '' ? null : Number(r.rhalf),
      pa: r.position_angle === '' ? null : Number(r.position_angle),
      ba: r.ellipticity === '' ? null : 1 - Number(r.ellipticity),
      inc: null,
      ttype: null,
      gasRich: Number(r.flux_HI) > 0,
      group:
        HOST_GROUP[(r.host || '').toLowerCase()] ??
        (r.table === 'misc' ? 'Local Volume' : 'Local Volume dwarf'),
      key: r.key,
    });
  }
  log(`LVDB ${version}: ${recs.length} galaxies`);
  return recs.map((r) => finishRecord(r, ngc, 'LVDB'));
}

// ---------------------------------------------------------------------------
// shared: join OpenNGC structure, fill gaps, produce the app record
// ---------------------------------------------------------------------------

function finishRecord(r, ngc, source) {
  const n = ngc?.get(nameKey(r.name)) ?? null;
  let type = mapHubble(n?.hubble) ?? null;
  if (!type && r.ttype !== null && r.ttype !== undefined && r.ttype !== '') {
    const t = Number(r.ttype);
    if (Number.isFinite(t))
      type =
        t <= -4
          ? 'E'
          : t < 0
            ? 'S0'
            : t >= 9
              ? 'Irr'
              : t >= 8
                ? 'SBm'
                : `S${'abcd'[Math.min(3, Math.floor(t / 2))]}`;
  }
  if (!type) type = r.gasRich ? 'Irr' : Number.isFinite(r.mv) && r.mv < -18 ? 'Sb' : 'dSph';
  let diamKly;
  if (n?.majAx) diamKly = arcminToKly(n.majAx, r.distMly);
  else if (r.diamArcmin) diamKly = arcminToKly(r.diamArcmin, r.distMly);
  else if (r.rhArcmin)
    diamKly = arcminToKly(r.rhArcmin * 5, r.distMly); // visible extent ≈ 5 r_h across
  else if (Number.isFinite(r.mv)) diamKly = sizeFromMag(r.mv);
  else diamKly = 1;
  let ba = n?.majAx && n?.minAx ? n.minAx / n.majAx : r.ba;
  if ((ba === null || !Number.isFinite(ba)) && r.inc !== null && Number.isFinite(r.inc)) {
    ba = Math.sqrt(Math.cos(r.inc * DEG) ** 2 * (1 - 0.04) + 0.04);
  }
  let mv = r.mv;
  if (!Number.isFinite(mv) && n) {
    const dm = 5 * Math.log10((r.distMly * 1e6) / LY_PER_PC) - 5;
    mv = (n.vmag ?? (n.bmag !== null ? n.bmag - 0.7 : NaN)) - dm;
  }
  const override = DISPLAY[r.name];
  const display = override?.[0] ?? n?.common ?? r.name;
  const aliases = new Set([r.name]);
  if (n) {
    aliases.add(n.name.replace(/^(NGC|IC)0*/, '$1 '));
    if (n.messier) aliases.add(`M${n.messier}`);
  }
  aliases.delete(display);
  return {
    name: display,
    ra: r.ra,
    dec: r.dec,
    distMly: Math.round(r.distMly * 1e4) / 1e4,
    type,
    diamKly: Math.round(diamKly * 100) / 100,
    pa: n?.pa ?? r.pa ?? 0,
    ba: Math.round(Math.min(1, Math.max(0.1, ba ?? 1)) * 1000) / 1000,
    mv: Number.isFinite(mv) ? Math.round(mv * 100) / 100 : -10,
    wiki: override?.[1] ?? (n?.common ?? r.name).replace(/ /g, '_'),
    group: r.group ?? 'Local Volume',
    aliases: [...aliases],
    source: n ? `${source}+OpenNGC` : source,
  };
}

// ---------------------------------------------------------------------------

async function buildObjects(ngc) {
  return NOTABLE_OBJECTS.map(([name, ra, dec, distLy, kind, sizeLy, color, wiki, aliases]) => {
    const al = aliases ? aliases.split(',') : [];
    const n = [name, ...al].map((x) => ngc?.get(nameKey(x))).find(Boolean);
    return {
      name,
      ra: n && Number.isFinite(n.ra) ? n.ra : ra,
      dec: n && Number.isFinite(n.dec) ? n.dec : dec,
      distLy,
      kind,
      // Physical size from OpenNGC's angular size where available.
      sizeLy: n?.majAx ? Math.round(2 * distLy * Math.tan((n.majAx / 120) * DEG) * 100) / 100 : sizeLy,
      color,
      wiki,
      aliases: al,
    };
  });
}

export async function buildGalaxies() {
  const ngc = await loadOpenNgc();
  let galaxies = await fromVizier(ngc);
  let source = 'VizieR (McConnachie 2012 + UNGC)';
  if (!galaxies) {
    galaxies = await fromLvdb(ngc);
    source = 'Local Volume Database + OpenNGC';
  }
  if (!galaxies) {
    warn('Galaxies: all sources unreachable — using the hand-transcribed placeholder');
    galaxies = PLACEHOLDER_GALAXIES.map(
      ([name, ra, dec, distMly, type, diamKly, pa, ba, mv, wiki, group, aliases]) => ({
        name,
        ra,
        dec,
        distMly,
        type,
        diamKly,
        pa,
        ba,
        mv,
        wiki,
        group,
        aliases: aliases ? aliases.split(',') : [],
        source: 'placeholder',
      }),
    );
    source = 'placeholder';
  }
  // Brightest first (labels and quality tiers favour the head of the list).
  galaxies.sort((a, b) => a.mv - b.mv);
  const objects = await buildObjects(ngc);
  await writeOut('data/galaxies.json', JSON.stringify(galaxies));
  await writeOut('data/objects.json', JSON.stringify(objects));
  log(`galaxies: ${galaxies.length} from ${source}; notable objects: ${objects.length}`);
  return { source, count: galaxies.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildGalaxies();
}
