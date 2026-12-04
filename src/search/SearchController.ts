/**
 * One search bar for everything: bundled catalogues (instant, fuzzy), Earth
 * places (Google Places via /api/places, OSM fallback), asteroids and comets
 * (JPL SBDB via /api/sbdb), any named sky object (CDS Sesame, from the
 * browser) and coordinates (lat/lon or RA/Dec).
 */
import { OBSERVABLE, STRUCTURES } from '../layers/cosmos/structures';
import Fuse from 'fuse.js';
import type { Engine } from '../engine/Engine';
import type { SbdbResponse } from '../../api/sbdb';
import { formatDistanceString, METERS_PER_LY, METERS_PER_MLY, METERS_PER_PC } from '../engine/units';
import { exoHostId, exoPlanetId, hostAliases, planetAliases } from '../data/exoplanets';
import { SPACECRAFT } from '../data/spacecraft';
import { placeSpec } from '../nav/targets';
import {
  autocompletePlaces,
  newSessionToken,
  placeDetails,
  placesBackend,
  searchOsm,
  textSearchPlaces,
  type PlaceDetails,
} from '../data/places';
import { formatDec, formatRa, looksLikeSkyCoordinates, parseLatLon, parseRaDec } from './coords';
import { hasWikiArticle, KIND_LABEL, placeFraming, type PlaceKind } from './placeFraming';
import { estimateDistance, resolveName, typeName } from './sesame';

export type SearchGroup = 'earth' | 'solar' | 'stars' | 'deep';

export const GROUP_LABELS: Record<SearchGroup, string> = {
  earth: 'Earth',
  solar: 'Solar System',
  stars: 'Stars',
  deep: 'Deep Sky',
};

export type SearchAction =
  | { type: 'target'; id: string }
  | { type: 'place'; placeId: string }
  | { type: 'placeResolved'; place: PlaceDetails }
  | { type: 'smallbody'; sstr: string }
  | { type: 'sky'; name: string }
  | { type: 'latlon'; lat: number; lon: number }
  | { type: 'radec'; ra: number; dec: number };

export interface SearchItem {
  key: string;
  group: SearchGroup;
  title: string;
  subtitle?: string;
  tag: string;
  action: SearchAction;
  /** Lower is better (0 = exact). */
  score: number;
}

export type Provider = 'places' | 'sbdb' | 'sesame';

export interface SearchState {
  query: string;
  items: SearchItem[];
  pending: Provider[];
  /** True when Earth results come from Google (attribution required). */
  google: boolean;
}

interface LocalEntry {
  id: string;
  title: string;
  aliases: string[];
  group: SearchGroup;
  tag: string;
  subtitle?: string;
}

const RECENT_KEY = 'starfall.recentSearches';
const MAX_RECENT = 8;

export interface RecentSearch {
  title: string;
  subtitle?: string;
  tag: string;
  group: SearchGroup;
  action: SearchAction;
}

export function loadRecent(): RecentSearch[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function saveRecent(item: SearchItem): void {
  // Google place details may not be stored; keep only the place id (allowed by the Places terms).
  const action =
    item.action.type === 'placeResolved' && item.action.place.source === 'google'
      ? ({ type: 'place', placeId: item.action.place.id } as const)
      : item.action;
  const entry: RecentSearch = {
    title: item.title,
    subtitle: item.subtitle,
    tag: item.tag,
    group: item.group,
    action,
  };
  const list = loadRecent().filter((r) => !(r.title === entry.title && r.tag === entry.tag));
  list.unshift(entry);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
  } catch {
    /* private mode */
  }
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export class SearchController {
  private fuse: Fuse<LocalEntry> | null = null;
  private indexSignature = '';
  private seq = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private abort: AbortController | null = null;
  private session = newSessionToken();
  state: SearchState = { query: '', items: [], pending: [], google: false };
  onChange: (s: SearchState) => void = () => undefined;

  constructor(private readonly engine: Engine) {}

  // ---------------------------------------------------------------- local index

  private ensureIndex(): Fuse<LocalEntry> {
    const e = this.engine;
    const craft = SPACECRAFT.filter((c) => e.spacecraftLayer.ephemeris.has(c.id));
    const sig = `${e.stars?.names.length ?? 0}/${e.extragalacticLayer.galaxies.length}/${e.galaxyLayer.objects.length}/${e.exoplanets?.hosts.length ?? 0}/${craft.length}`;
    if (this.fuse && sig === this.indexSignature) return this.fuse;
    const entries: LocalEntry[] = [];
    for (const b of e.universe.bodies) {
      const def = b.def;
      const parent = def.parent ? e.universe.get(def.parent).def.name : '';
      entries.push({
        id: `body:${def.id}`,
        title: def.name,
        aliases: [],
        group: 'solar',
        tag:
          def.kind === 'star'
            ? 'Star'
            : def.kind === 'moon'
              ? 'Moon'
              : def.kind === 'dwarf'
                ? 'Dwarf planet'
                : 'Planet',
        subtitle: def.kind === 'moon' ? `Moon of ${parent}` : def.id === 'sun' ? 'Our star' : undefined,
      });
    }
    for (const c of craft) {
      entries.push({
        id: `craft:${c.id}`,
        title: c.name,
        aliases: c.aliases,
        group: 'solar',
        tag: 'Spacecraft',
        subtitle: c.blurb,
      });
    }
    for (const s of e.stars?.names ?? []) {
      if (s.i === 0) continue;
      entries.push({
        id: `star:${s.i}`,
        title: s.n,
        aliases: [s.d, s.hip ? `HIP ${s.hip}` : ''].filter(Boolean),
        group: 'stars',
        tag: 'Star',
        subtitle: `${s.d && s.d !== s.n ? `${s.d} · ` : ''}${formatDistanceString(s.ly * METERS_PER_LY)}`,
      });
    }
    e.extragalacticLayer.galaxies.forEach((g, i) => {
      entries.push({
        id: g.self ? 'galaxy:milky-way' : `galaxy:${i}`,
        title: g.name,
        aliases: g.aliases,
        group: 'deep',
        tag: 'Galaxy',
        subtitle: g.self ? 'Our galaxy' : formatDistanceString(g.distMly * METERS_PER_MLY),
      });
    });
    e.galaxyLayer.objects.forEach((o, i) => {
      entries.push({
        id: `object:${i}`,
        title: o.name,
        aliases: o.aliases,
        group: 'deep',
        tag:
          o.kind === 'open-cluster' || o.kind === 'globular'
            ? 'Cluster'
            : o.kind === 'black-hole'
              ? 'Black hole'
              : 'Nebula',
        subtitle: formatDistanceString(o.distLy * METERS_PER_LY),
      });
    });
    for (const h of e.exoplanets?.hosts ?? []) {
      const dist = formatDistanceString(h.d * METERS_PER_PC);
      entries.push({
        id: exoHostId(h),
        title: h.n,
        aliases: hostAliases(h.n),
        group: 'stars',
        tag: 'Planetary system',
        subtitle: `${h.p.length} planet${h.p.length === 1 ? '' : 's'} · ${dist}`,
      });
      for (const p of h.p) {
        entries.push({
          id: exoPlanetId(h, p),
          title: p.n,
          aliases: planetAliases(h, p),
          group: 'stars',
          tag: 'Exoplanet',
          subtitle: `${p.dm ?? 'Exoplanet'}${p.y ? `, ${p.y}` : ''} · ${dist}`,
        });
      }
    }
    for (const st of [OBSERVABLE, ...STRUCTURES]) {
      entries.push({
        id: st.id,
        title: st.name,
        aliases: st.id === OBSERVABLE.id ? ['Universe', 'Cosmic microwave background', 'CMB'] : [],
        group: 'deep',
        tag: st.id === OBSERVABLE.id ? 'Universe' : 'Structure',
        subtitle:
          st.id === OBSERVABLE.id
            ? '46.5 Gly radius, centred on us'
            : formatDistanceString(st.distLy * METERS_PER_LY),
      });
    }
    this.fuse = new Fuse(entries, {
      keys: [
        { name: 'title', weight: 2 },
        { name: 'aliases', weight: 1 },
      ],
      includeScore: true,
      ignoreLocation: true,
      threshold: 0.26,
      minMatchCharLength: 2,
    });
    this.indexSignature = sig;
    return this.fuse;
  }

  // ---------------------------------------------------------------- querying

  private emit(patch: Partial<SearchState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  private addItems(seq: number, items: SearchItem[], done: Provider, google?: boolean): void {
    if (seq !== this.seq) return;
    const keys = new Set(this.state.items.map((i) => i.key));
    this.emit({
      items: [...this.state.items, ...items.filter((i) => !keys.has(i.key))],
      pending: this.state.pending.filter((p) => p !== done),
      google: google ?? this.state.google,
    });
  }

  private finish(seq: number, p: Provider): void {
    if (seq === this.seq) this.emit({ pending: this.state.pending.filter((x) => x !== p) });
  }

  private later(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }

  /** Starts a search; results stream in through {@link onChange}. */
  search(query: string): void {
    const seq = ++this.seq;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.abort?.abort();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    const q = query.trim();
    if (q.length === 0) {
      this.emit({ query, items: [], pending: [], google: false });
      return;
    }
    const items: SearchItem[] = [];

    // Coordinates
    const ll = parseLatLon(q);
    const rd = parseRaDec(q);
    const skyFirst = looksLikeSkyCoordinates(q);
    if (ll && !skyFirst) {
      items.push({
        key: `ll:${ll.lat},${ll.lon}`,
        group: 'earth',
        title: `${ll.lat.toFixed(5)}°, ${ll.lon.toFixed(5)}°`,
        subtitle: 'Latitude, longitude',
        tag: 'Coordinates',
        action: { type: 'latlon', lat: ll.lat, lon: ll.lon },
        score: 0,
      });
    }
    if (rd) {
      items.push({
        key: `rd:${rd.ra},${rd.dec}`,
        group: 'deep',
        title: `RA ${formatRa(rd.ra)}  Dec ${formatDec(rd.dec)}`,
        subtitle: 'Sky position (J2000)',
        tag: 'Coordinates',
        action: { type: 'radec', ra: rd.ra, dec: rd.dec },
        score: skyFirst ? 0 : 0.05,
      });
    }
    const isCoords = !!(ll || rd);

    // Local catalogues (instant)
    let exactLocal = false;
    if (!isCoords && q.length >= 2) {
      const nq = norm(q);
      for (const r of this.ensureIndex().search(q, { limit: 14 })) {
        const e = r.item;
        const exact = norm(e.title) === nq || e.aliases.some((a) => norm(a) === nq);
        exactLocal ||= exact;
        items.push({
          key: e.id,
          group: e.group,
          title: e.title,
          subtitle: e.subtitle,
          tag: e.tag,
          action: { type: 'target', id: e.id },
          score: exact ? 0 : (r.score ?? 0.5),
        });
      }
    }

    const pending: Provider[] = [];
    if (!isCoords && q.length >= 2) pending.push('places', 'sbdb');
    if (!isCoords && !exactLocal && q.length >= 2) pending.push('sesame');
    this.emit({ query, items, pending, google: false });
    if (isCoords || q.length < 2) return;

    const near = this.nearEarth();

    // Earth places
    this.later(220, async () => {
      try {
        const sugg = await autocompletePlaces(q, this.session, near, signal);
        if (sugg) {
          this.addItems(
            seq,
            sugg.map((s, k) => ({
              key: `gp:${s.placeId}`,
              group: 'earth' as const,
              title: s.main,
              subtitle: s.secondary,
              tag: s.typeLabel,
              action: { type: 'place' as const, placeId: s.placeId },
              score: 0.3 + k * 0.01,
            })),
            'places',
            true,
          );
          return;
        }
        // No Google backend (local dev): OpenStreetMap, debounced harder per its usage policy.
        if (q.length < 3) return this.finish(seq, 'places');
        await new Promise((r) => setTimeout(r, 600));
        if (seq !== this.seq) return;
        const osm = await searchOsm(q, signal);
        this.addItems(
          seq,
          osm.map((p, k) => placeItem(p, 0.3 + k * 0.01)),
          'places',
          false,
        );
      } catch (e) {
        if ((e as Error).name !== 'AbortError') this.finish(seq, 'places');
      }
    });

    // Asteroids and comets
    this.later(450, async () => {
      try {
        const exact = await sbdb(`sstr=${encodeURIComponent(q)}`, signal);
        const found: SearchItem[] = [];
        if (exact?.type === 'object') {
          const b = exact.body;
          found.push({
            key: `sb:${b.lookup}`,
            group: 'solar',
            title: b.displayName,
            subtitle: [b.orbitClass, b.displayName !== b.fullname ? b.fullname : '']
              .filter(Boolean)
              .join(' · '),
            tag: b.kind === 'comet' ? 'Comet' : 'Asteroid',
            action: { type: 'smallbody', sstr: b.lookup },
            score: 0.15,
          });
        } else if (exact?.type === 'list') {
          exact.list
            .slice(0, 6)
            .forEach((x, k) => found.push(smallBodyListItem(x.name, x.pdes, 0.2 + k * 0.01)));
        }
        this.addItems(seq, found, 'sbdb');
        if (exact && exact.type !== 'none') return;
        if (q.length >= 3 && /^[\p{L}' -]+$/u.test(q)) {
          this.emit({ pending: [...this.state.pending, 'sbdb'] });
          const pre = await sbdb(`prefix=${encodeURIComponent(q)}`, signal);
          if (pre?.type === 'list')
            this.addItems(
              seq,
              pre.list.slice(0, 5).map((x, k) => smallBodyListItem(x.name, x.pdes, 0.45 + k * 0.01)),
              'sbdb',
            );
          else this.finish(seq, 'sbdb');
        }
      } catch (e) {
        if ((e as Error).name !== 'AbortError') this.finish(seq, 'sbdb');
      }
    });

    // Any named sky object (CDS Sesame, from the browser)
    if (!exactLocal) {
      this.later(650, async () => {
        try {
          const r = await resolveName(q, signal);
          if (!r) return this.finish(seq, 'sesame');
          const dist = estimateDistance(r);
          const title = displayFor(r.id, r.aliases, q);
          this.addItems(
            seq,
            [
              {
                key: `sky:${r.id}`,
                group: r.category === 'star' ? 'stars' : 'deep',
                title,
                subtitle: `${r.resolver} · ${dist ? formatDistanceString(dist.meters) : 'distance unknown'}`,
                tag: typeName(r),
                action: { type: 'sky', name: q },
                score: 0.2,
              },
            ],
            'sesame',
          );
        } catch (e) {
          if ((e as Error).name !== 'AbortError') this.finish(seq, 'sesame');
        }
      });
    }
  }

  /** Camera lat/lon when near Earth (biases place results). */
  private nearEarth(): { lat: number; lon: number } | null {
    const t = this.engine.currentView();
    return t.frame === 'earth' && t.alt < 3_000_000 ? { lat: t.lat, lon: t.lon } : null;
  }

  /** Enter without picking a suggestion: Places text search (exact addresses). */
  async textSearch(q: string): Promise<SearchItem[]> {
    const res = await textSearchPlaces(q, this.nearEarth());
    return res.map((p, k) => placeItem(p, 0.3 + k * 0.01));
  }

  // ---------------------------------------------------------------- actions

  /** Runs a result: resolves it if needed, flies there and selects it. */
  async run(item: SearchItem | RecentSearch): Promise<void> {
    const e = this.engine;
    const a = item.action;
    let id: string;
    switch (a.type) {
      case 'target':
        id = a.id;
        break;
      case 'place': {
        const p = await placeDetails(a.placeId, this.session);
        this.session = newSessionToken(); // a details call ends the Autocomplete session
        id = this.registerPlace(p);
        break;
      }
      case 'placeResolved':
        id = this.registerPlace(a.place);
        break;
      case 'latlon':
        id = this.registerPlace({
          id: `ll:${a.lat},${a.lon}`,
          name: `${a.lat.toFixed(5)}°, ${a.lon.toFixed(5)}°`,
          address: '',
          lat: a.lat,
          lon: a.lon,
          viewport: null,
          kind: 'coordinates',
          typeLabel: 'Coordinates',
          source: 'osm',
        });
        break;
      case 'smallbody': {
        const r = await sbdb(`sstr=${encodeURIComponent(a.sstr)}`);
        if (!r || r.type !== 'object') throw new Error('JPL did not return an orbit for this object.');
        id = e.addSmallBody(r.body);
        break;
      }
      case 'sky': {
        const r = await resolveName(a.name);
        if (!r) throw new Error(`SIMBAD/NED could not resolve “${a.name}”.`);
        id = e.addSkyObject(r, a.name);
        break;
      }
      case 'radec':
        id = e.addSkyDirection(a.ra, a.dec);
        break;
    }
    if ('key' in item) saveRecent(item);
    e.select(id);
    if (!e.flyTo(id)) throw new Error('That object is not available yet.');
  }

  /** Registers a place target with its search details (type, address) and returns its id. */
  private registerPlace(p: PlaceDetails): string {
    const kind: PlaceKind = p.kind;
    const f = placeFraming(kind, p.viewport);
    const id = `place:${placeSpec({ lat: p.lat, lon: p.lon, alt: f.distance, heading: 0, pitch: f.pitch }, p.name)}`;
    const t = this.engine.targets.resolve(id);
    if (!t) throw new Error('Invalid place');
    t.type = p.typeLabel || KIND_LABEL[kind];
    t.wiki = hasWikiArticle(kind) ? p.name : undefined;
    if (p.address) t.facts = { Address: p.address, ...t.facts };
    t.note =
      p.source === 'google'
        ? 'Place data © Google'
        : p.source === 'osm' && kind !== 'coordinates'
          ? 'Place data © OpenStreetMap contributors'
          : undefined;
    this.engine.targets.register(t);
    return id;
  }

  backend(): 'unknown' | 'google' | 'osm' {
    return placesBackend();
  }
}

function placeItem(p: PlaceDetails, score: number): SearchItem {
  return {
    key: `pl:${p.id}`,
    group: 'earth',
    title: p.name,
    subtitle: p.address && p.address !== p.name ? p.address : undefined,
    tag: p.typeLabel,
    action: { type: 'placeResolved', place: p },
    score,
  };
}

function smallBodyListItem(name: string, pdes: string, score: number): SearchItem {
  const comet = /^[PCDXI]\/|^\d+[PDI]\b/.test(name);
  return {
    key: `sb:${pdes}`,
    group: 'solar',
    title: name,
    tag: comet ? 'Comet' : 'Asteroid',
    action: {
      type: 'smallbody',
      sstr: comet && /^[PCDXI]\//.test(name) ? name.replace(/ \(.*\)$/, '') : pdes,
    },
    score,
  };
}

function displayFor(id: string, aliases: string[], q: string): string {
  const nq = norm(q);
  return [id, ...aliases].find((a) => norm(a) === nq) ?? id;
}

let sbdbAvailable = true;

/** Calls /api/sbdb; null when the function is not deployed (local dev). */
async function sbdb(params: string, signal?: AbortSignal): Promise<SbdbResponse | null> {
  if (!sbdbAvailable) return null;
  const res = await fetch(`/api/sbdb?${params}`, { signal });
  const ct = res.headers.get('content-type') ?? '';
  if (res.status === 404 || res.status === 405 || !ct.includes('json')) {
    sbdbAvailable = false;
    return null;
  }
  if (!res.ok) throw new Error(`sbdb ${res.status}`);
  return (await res.json()) as SbdbResponse;
}
