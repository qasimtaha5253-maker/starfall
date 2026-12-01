/**
 * CDS Sesame name resolver (SIMBAD → NED → VizieR), called from the browser:
 * CDS refuses cloud IPs, so this must not go through a server. Uses the same
 * plain-text endpoint and mirrors as CDS's own Aladin Lite (CORS-enabled).
 */
import { LY_PER_PC, METERS_PER_LY, METERS_PER_PC, SPEED_OF_LIGHT } from '../engine/units';

export const SESAME_MIRRORS = [
  'https://cds.unistra.fr/cgi-bin/nph-sesame/-oI/SNV?',
  'https://vizier.cfa.harvard.edu/viz-bin/nph-sesame/-oI/SNV?',
  'https://vizier.idia.ac.za/viz-bin/nph-sesame/-oI/SNV?',
];

export type SkyCategory = 'star' | 'galaxy' | 'quasar' | 'nebula' | 'cluster' | 'galaxy-group' | 'other';

export interface SesameResult {
  /** Main identifier, e.g. "* alf Ori", "NGC 1300". */
  id: string;
  /** Short object type code (SIMBAD/NED), e.g. "s*r", "GiG", "G". */
  otype: string;
  category: SkyCategory;
  /** J2000 position, degrees. */
  ra: number;
  dec: number;
  /** Parallax and its error, milliarcseconds. */
  plx?: number;
  plxErr?: number;
  /** Radial velocity (km/s) or redshift. */
  velocity?: { kind: 'v' | 'z'; value: number };
  /** Morphological type (galaxies), e.g. "SB(rs)bc". */
  morph?: string;
  /** Spectral type (stars). */
  spType?: string;
  /** Apparent V magnitude. */
  vmag?: number;
  aliases: string[];
  resolver: 'SIMBAD' | 'NED' | 'VizieR' | 'Sesame';
}

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined;
  const v = Number(s);
  return Number.isFinite(v) ? v : undefined;
};

/** Parses Sesame's plain-text ("%"-prefixed) output. Returns null when nothing was found. */
export function parseSesame(text: string): SesameResult | null {
  let ra: number | undefined;
  let dec: number | undefined;
  let id = '';
  let otype = '';
  let resolver: SesameResult['resolver'] = 'Sesame';
  const out: Partial<SesameResult> = {};
  const aliases: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const r = /^#=([SNV])=/.exec(line);
    if (r && ra === undefined) {
      resolver = r[1] === 'S' ? 'SIMBAD' : r[1] === 'N' ? 'NED' : 'VizieR';
      continue;
    }
    const m = /^%(\S+)\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, tag, rest] = m;
    const f = rest.split(/\s+/);
    switch (tag) {
      case 'J':
        if (ra === undefined) {
          ra = num(f[0]);
          dec = num(f[1]);
        }
        break;
      case 'I.0':
        if (!id) id = rest.trim().replace(/\s+/g, ' ');
        break;
      case 'I':
        aliases.push(
          rest
            .trim()
            .replace(/^NAME\s+/, '')
            .replace(/\s+/g, ' '),
        );
        break;
      case 'C.0':
        if (!otype) otype = f[0];
        break;
      case 'X': {
        const v = num(f[0]);
        const e = /\[([\d.]+)/.exec(rest);
        if (v !== undefined && out.plx === undefined) {
          out.plx = v;
          if (e) out.plxErr = Number(e[1]);
        }
        break;
      }
      case 'V': {
        const kind = f[0] === 'z' ? 'z' : f[0] === 'v' ? 'v' : null;
        const v = num(f[1]);
        if (kind && v !== undefined && !out.velocity) out.velocity = { kind, value: v };
        break;
      }
      case 'T':
        if (!out.morph) out.morph = f[0];
        break;
      case 'S':
        if (!out.spType) out.spType = f[0];
        break;
      case 'M.V':
        if (out.vmag === undefined) out.vmag = num(f[0]);
        break;
    }
  }
  if (ra === undefined || dec === undefined) return null;
  if (!id) id = aliases[0] ?? '';
  return {
    ...out,
    id,
    otype,
    category: categoryOf(otype),
    ra,
    dec,
    aliases: [...new Set(aliases.filter((a) => a && a !== id))],
    resolver,
  };
}

const GALAXY_CODES = new Set([
  'G',
  'GiC',
  'BiC',
  'GiP',
  'Sy1',
  'Sy2',
  'AGN',
  'LIN',
  'LSB',
  'IG',
  'GPair',
  'GTrpl',
]);
const QUASAR_CODES = new Set(['QSO', 'Bla', 'BLL', 'OVV', 'Q?']);
const NEBULA_CODES = new Set([
  'PN',
  'HII',
  'SNR',
  'RNe',
  'DNe',
  'EmO',
  'ISM',
  'MoC',
  'Cld',
  'bub',
  'SFR',
  'GNe',
  'BNe',
  'Neb',
  'HH',
  'cor',
  'glb',
]);
const CLUSTER_CODES = new Set(['GlC', 'OpC', 'Cl*', 'As*', 'St*', 'MGr', 'C?*', 'Gl?']);
const GROUP_CODES = new Set(['GrG', 'CGG', 'ClG', 'SCG', 'PaG', 'GClstr', 'GGroup', 'BClG']);

/** SIMBAD / NED object type code → broad category. */
export function categoryOf(otype: string): SkyCategory {
  const t = otype.trim();
  if (!t) return 'other';
  if (GROUP_CODES.has(t)) return 'galaxy-group';
  if (QUASAR_CODES.has(t)) return 'quasar';
  if (CLUSTER_CODES.has(t)) return 'cluster';
  if (NEBULA_CODES.has(t)) return 'nebula';
  if (GALAXY_CODES.has(t) || /^[A-Za-z0-9]{1,3}G$/.test(t)) return 'galaxy';
  if (t.includes('*') || /^(Psr|WD|BD|X|Pl|Pl\?|No|SN|LXB|HXB|CV|Ce|RR|Mi|LP|Em|Be|C\*|S\*|TT)/.test(t))
    return 'star';
  return 'other';
}

const TYPE_NAMES: Record<string, string> = {
  '*': 'Star',
  '**': 'Double star',
  'V*': 'Variable star',
  's*r': 'Red supergiant',
  's*b': 'Blue supergiant',
  's*y': 'Yellow supergiant',
  'sg*': 'Supergiant star',
  'RG*': 'Red giant',
  'WD*': 'White dwarf',
  'BD*': 'Brown dwarf',
  'PM*': 'High proper-motion star',
  'EB*': 'Eclipsing binary',
  'SB*': 'Spectroscopic binary',
  'Ce*': 'Cepheid variable',
  'Mi*': 'Mira variable',
  Psr: 'Pulsar',
  Pl: 'Exoplanet',
  G: 'Galaxy',
  GiG: 'Galaxy in a group',
  GiC: 'Galaxy in a cluster',
  GiP: 'Galaxy in a pair',
  BiC: 'Brightest galaxy in a cluster',
  SBG: 'Starburst galaxy',
  Sy1: 'Seyfert 1 galaxy',
  Sy2: 'Seyfert 2 galaxy',
  SyG: 'Seyfert galaxy',
  AGN: 'Active galactic nucleus',
  LIN: 'LINER galaxy',
  EmG: 'Emission-line galaxy',
  rG: 'Radio galaxy',
  IG: 'Interacting galaxies',
  LSB: 'Low surface brightness galaxy',
  QSO: 'Quasar',
  Bla: 'Blazar',
  BLL: 'BL Lac object',
  PN: 'Planetary nebula',
  HII: 'H II region',
  SNR: 'Supernova remnant',
  RNe: 'Reflection nebula',
  DNe: 'Dark nebula',
  MoC: 'Molecular cloud',
  GlC: 'Globular cluster',
  OpC: 'Open cluster',
  'Cl*': 'Star cluster',
  'As*': 'Stellar association',
  GrG: 'Group of galaxies',
  CGG: 'Compact group of galaxies',
  ClG: 'Cluster of galaxies',
  SCG: 'Supercluster of galaxies',
  PaG: 'Pair of galaxies',
};

const CATEGORY_NAMES: Record<SkyCategory, string> = {
  star: 'Star',
  galaxy: 'Galaxy',
  quasar: 'Quasar',
  nebula: 'Nebula',
  cluster: 'Star cluster',
  'galaxy-group': 'Galaxy group',
  other: 'Astronomical object',
};

export function typeName(r: Pick<SesameResult, 'otype' | 'category'>): string {
  return TYPE_NAMES[r.otype] ?? CATEGORY_NAMES[r.category];
}

const H0 = 70; // km/s/Mpc
const OMEGA_M = 0.3;

/** Comoving distance (m) for a redshift in flat ΛCDM (H0 = 70, Ωm = 0.3). */
export function comovingDistance(z: number): number {
  const steps = 200;
  let s = 0;
  for (let i = 0; i <= steps; i++) {
    const zi = (z * i) / steps;
    const e = Math.sqrt(OMEGA_M * (1 + zi) ** 3 + (1 - OMEGA_M));
    s += (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2) / e;
  }
  const integral = (s * z) / (3 * steps);
  return ((SPEED_OF_LIGHT / 1000 / H0) * integral * 1e6 * METERS_PER_PC) as number;
}

export interface DistanceEstimate {
  meters: number;
  method: 'parallax' | 'redshift';
}

/**
 * Distance from parallax (stars, clusters, nebulae with a measured parallax)
 * or from redshift via the Hubble flow (galaxies and beyond, cz > 500 km/s).
 * Null when neither is reliable.
 */
export function estimateDistance(r: SesameResult): DistanceEstimate | null {
  if (r.plx !== undefined && r.plx > 0.05) {
    const snr = r.plxErr ? r.plx / r.plxErr : 10;
    if (snr >= 3) return { meters: (1000 / r.plx) * METERS_PER_PC, method: 'parallax' };
  }
  const extragalactic = r.category === 'galaxy' || r.category === 'quasar' || r.category === 'galaxy-group';
  if (r.velocity && extragalactic) {
    const z = r.velocity.kind === 'z' ? r.velocity.value : r.velocity.value / (SPEED_OF_LIGHT / 1000);
    if (z * (SPEED_OF_LIGHT / 1000) > 500) return { meters: comovingDistance(z), method: 'redshift' };
  }
  return null;
}

/** Where to put the camera's goal along the line of sight when the distance is unknown (m). */
export function assumedDistance(category: SkyCategory): number {
  switch (category) {
    case 'galaxy':
    case 'galaxy-group':
      return 50e6 * METERS_PER_LY;
    case 'quasar':
      return 1e9 * METERS_PER_LY;
    case 'nebula':
    case 'cluster':
      return 3_000 * METERS_PER_LY;
    default:
      return 1_000 * METERS_PER_LY;
  }
}

/** Hubble/de Vaucouleurs type → the app's galaxy type vocabulary (as in build-galaxies.mjs). */
export function mapMorphology(h: string | undefined): string {
  if (!h) return 'Sb';
  const t = h.trim();
  if (/^E/.test(t)) return 'E';
  if (/^S0|^SA0|^SB0|^SAB0/.test(t)) return 'S0';
  if (/^I|m$|^dI/.test(t)) return /^SB|^IB|^SAB/.test(t) ? 'SBm' : 'Irr';
  const stage = (/([abcd]+)/.exec(t.replace(/^S(AB|A|B)?/, '')) ?? [])[1] ?? 'b';
  return (/^SB|^SAB/.test(t) ? 'SB' : 'S') + stage;
}

/** Rough optical diameter (kly) from apparent magnitude and distance. */
export function galaxyDiameterKly(vmag: number | undefined, distMeters: number): number {
  if (vmag === undefined) return 60;
  const distPc = distMeters / METERS_PER_PC;
  const absMag = vmag - 5 * Math.log10(distPc / 10);
  return Math.min(300, Math.max(3, Math.pow(10, -0.2 * absMag - 2.7) * LY_PER_PC));
}

const cache = new Map<string, Promise<SesameResult | null>>();

/** Resolves a name with Sesame, trying each mirror in turn. */
export function resolveName(name: string, signal?: AbortSignal): Promise<SesameResult | null> {
  const key = name.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  const p = (async () => {
    let lastError: unknown = null;
    for (const base of SESAME_MIRRORS) {
      try {
        const res = await fetch(base + encodeURIComponent(name.trim()), { signal });
        if (!res.ok) continue;
        return parseSesame(await res.text());
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        lastError = e;
      }
    }
    if (lastError) throw lastError;
    return null;
  })();
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}
