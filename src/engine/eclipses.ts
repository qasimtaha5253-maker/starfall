/**
 * Upcoming (and past) solar and lunar eclipses, computed in the browser with
 * astronomy-engine for any date the Solar System is shown at.
 */
import { Vector3 } from 'three';
import {
  Body,
  EclipseKind,
  GeoMoon,
  HelioVector,
  KM_PER_AU,
  MakeTime,
  NextGlobalSolarEclipse,
  NextLunarEclipse,
  Observer,
  SearchGlobalSolarEclipse,
  SearchLocalSolarEclipse,
  SearchLunarEclipse,
  type GlobalSolarEclipseInfo,
  type LunarEclipseInfo,
} from 'astronomy-engine';
import { createBodyShadows, findShadows } from './shadows';
import type { Universe } from './Universe';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export type EclipseFilter = 'all' | 'solar' | 'lunar';

export interface Eclipse {
  body: 'solar' | 'lunar';
  kind: 'total' | 'annular' | 'partial' | 'penumbral';
  /** Greatest eclipse and first / last contact anywhere on Earth (penumbra included), Unix ms. */
  peak: number;
  start: number;
  end: number;
  /** Seconds of totality or annularity: at the point of greatest eclipse, or of the whole Moon. */
  centralSeconds: number;
  /** Where the shadow's axis meets the ground at greatest eclipse (central solar eclipses). */
  lat?: number;
  lon?: number;
  /** Largest share of the Sun's disc hidden (solar), or of the Moon's disc in the umbra (lunar), 0–1. */
  obscuration?: number;
}

const KINDS: Record<EclipseKind, Eclipse['kind']> = {
  [EclipseKind.Total]: 'total',
  [EclipseKind.Annular]: 'annular',
  [EclipseKind.Partial]: 'partial',
  [EclipseKind.Penumbral]: 'penumbral',
};

const SUN_KM = 695_700;
const MOON_KM = 1_737.4;
const EARTH_KM = 6_371;

/** How far the Moon's penumbra is from touching Earth, km (negative: it does). */
function penumbraGap(ms: number): number {
  const t = MakeTime(new Date(ms));
  const e = HelioVector(Body.Earth, t);
  const m = GeoMoon(t);
  const sun = Math.hypot(e.x + m.x, e.y + m.y, e.z + m.z);
  const along = -((e.x + m.x) * m.x + (e.y + m.y) * m.y + (e.z + m.z) * m.z) / sun;
  const across = Math.sqrt(Math.max(m.x * m.x + m.y * m.y + m.z * m.z - along * along, 0));
  return (
    (across - ((SUN_KM / KM_PER_AU + MOON_KM / KM_PER_AU) * along) / sun) * KM_PER_AU - MOON_KM - EARTH_KM
  );
}

/** Time between `inside` (penumbra on Earth) and `outside` at which it first or last touches. */
function contact(inside: number, outside: number): number {
  let a = inside;
  let b = outside;
  while (Math.abs(b - a) > 10_000) {
    const mid = (a + b) / 2;
    if (penumbraGap(mid) < 0) a = mid;
    else b = mid;
  }
  return Math.round((a + b) / 2);
}

function fromSolar(e: GlobalSolarEclipseInfo): Eclipse {
  const peak = e.peak.date.getTime();
  const out: Eclipse = {
    body: 'solar',
    kind: KINDS[e.kind],
    peak,
    start: contact(peak, peak - 4 * HOUR),
    end: contact(peak, peak + 4 * HOUR),
    centralSeconds: 0,
    lat: e.latitude,
    lon: e.longitude,
    obscuration: e.obscuration,
  };
  if (e.latitude !== undefined && e.longitude !== undefined) {
    const local = SearchLocalSolarEclipse(
      new Date(peak - 6 * HOUR),
      new Observer(e.latitude, e.longitude, 0),
    );
    if (local.total_begin && local.total_end)
      out.centralSeconds = (local.total_end.time.ut - local.total_begin.time.ut) * 86_400;
  }
  return out;
}

function fromLunar(e: LunarEclipseInfo): Eclipse {
  const peak = e.peak.date.getTime();
  return {
    body: 'lunar',
    kind: KINDS[e.kind],
    peak,
    start: peak - e.sd_penum * MIN,
    end: peak + e.sd_penum * MIN,
    centralSeconds: e.sd_total * 120,
    obscuration: e.obscuration,
  };
}

/** Steps through one kind of eclipse in time order. */
function* solarFrom(ms: number): Generator<Eclipse> {
  let e = SearchGlobalSolarEclipse(new Date(ms - DAY));
  for (;;) {
    yield fromSolar(e);
    e = NextGlobalSolarEclipse(e.peak);
  }
}
function* lunarFrom(ms: number): Generator<Eclipse> {
  let e = SearchLunarEclipse(new Date(ms - DAY));
  for (;;) {
    yield fromLunar(e);
    e = NextLunarEclipse(e.peak);
  }
}

/** The next `count` eclipses that are not over yet at `ms`, in time order. */
export function eclipsesAfter(ms: number, count: number, filter: EclipseFilter = 'all'): Eclipse[] {
  const sources = [
    ...(filter !== 'lunar' ? [solarFrom(ms)] : []),
    ...(filter !== 'solar' ? [lunarFrom(ms)] : []),
  ];
  const heads = sources.map((s) => s.next().value as Eclipse);
  const out: Eclipse[] = [];
  while (out.length < count) {
    const i = heads.length > 1 && heads[1].peak < heads[0].peak ? 1 : 0;
    if (heads[i].end > ms) out.push(heads[i]);
    heads[i] = sources[i].next().value as Eclipse;
  }
  return out;
}

/** The last `count` eclipses that peaked before `ms`, in time order. */
export function eclipsesBefore(ms: number, count: number, filter: EclipseFilter = 'all'): Eclipse[] {
  // At least four eclipses a year, two of each kind.
  const years = count / (filter === 'all' ? 4 : 2) + 1;
  const out: Eclipse[] = [];
  let from = ms - years * 365.25 * DAY;
  while (out.length < 200) {
    const e = eclipsesAfter(from, 1, filter)[0];
    if (e.peak >= ms) break;
    out.push(e);
    from = e.end + 1;
  }
  return out.slice(-count);
}

export function eclipseTitle(e: Eclipse): string {
  return `${e.kind[0].toUpperCase()}${e.kind.slice(1)} ${e.body} eclipse`;
}

/** "4 min 32 s", "1 h 5 min". */
export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  if (s >= 3600) {
    const m = Math.round(s / 60);
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  }
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

/** "25.5° N, 33.2° E" */
export function formatLatLon(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(1)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(1)}° ${lon >= 0 ? 'E' : 'W'}`;
}

/**
 * Direction (Earth-fixed, unit) to look down from on a solar eclipse: over the
 * shadow, leaning toward the Sun so a shadow near the edge of the daylit side
 * is still seen lit. The universe must be at the eclipse's time.
 */
export function solarEclipseViewpoint(u: Universe): Vector3 {
  const sh = findShadows(u, u.get('earth'), createBodyShadows());
  const sun = new Vector3(sh.sun.x, sh.sun.y, sh.sun.z);
  const toSun = sun.clone().normalize();
  if (sh.count === 0) return toSun;
  const moon = new Vector3(sh.casters[0].x, sh.casters[0].y, sh.casters[0].z);
  const axis = moon.clone().sub(sun).normalize();
  // Point of the shadow axis nearest Earth's centre, then down to the ground.
  const near = moon.addScaledVector(axis, -moon.dot(axis));
  const d = near.length();
  const onGround = d < EARTH_KM ? near.addScaledVector(toSun, Math.sqrt(EARTH_KM * EARTH_KM - d * d)) : near;
  return onGround.normalize().addScaledVector(toSun, 0.35).normalize();
}
