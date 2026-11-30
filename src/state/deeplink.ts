/**
 * Shareable deep links. Every view is encoded in the URL hash:
 *
 *   #/earth/{lat},{lon},{alt}/h{heading},p{pitch}[/t/{targetId}]
 *     e.g. #/earth/43.6426,-79.3871,450m/h120,p-25
 *   #/space/{slug}/{distance}[/v{lon},{lat}][/t/{targetId}]
 *     e.g. #/space/andromeda/2.1Mly
 *     The camera sits `distance` from the object's centre, in the direction
 *     given by ecliptic longitude/latitude v (default: arrival direction), and
 *     looks at it.
 *
 * Pure functions (no engine imports) so they are unit-testable.
 */
import { distanceToken, parseDistance } from '../engine/units';

export interface EarthView {
  frame: 'earth';
  lat: number;
  lon: number;
  /** metres above the ellipsoid */
  alt: number;
  heading: number;
  pitch: number;
  /** Selected object id, if any. */
  target?: string;
}

export interface SpaceView {
  frame: 'space';
  /** Object slug, e.g. "andromeda", "mars", "sirius". */
  slug: string;
  /** Camera distance from the object's centre, metres. */
  distance: number;
  /** Camera direction from the object (ecliptic lon/lat, degrees). */
  view?: { lon: number; lat: number };
  target?: string;
}

export type ViewState = EarthView | SpaceView;

const round = (x: number, d: number) => Number(x.toFixed(d)).toString();

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'*]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function encodeView(v: ViewState): string {
  let s: string;
  if (v.frame === 'earth') {
    s = `#/earth/${round(v.lat, 5)},${round(v.lon, 5)},${distanceToken(v.alt)}/h${round(norm360(v.heading), 0)},p${round(v.pitch, 0)}`;
  } else {
    s = `#/space/${v.slug}/${distanceToken(v.distance)}`;
    if (v.view) s += `/v${round(norm360(v.view.lon), 1)},${round(v.view.lat, 1)}`;
  }
  if (v.target) s += `/t/${encodeURIComponent(v.target)}`;
  return s;
}

export function decodeView(hash: string): ViewState | null {
  const h = hash.replace(/^#?\/?/, '');
  const parts = h.split('/');
  let target: string | undefined;
  const tIdx = parts.indexOf('t');
  if (tIdx >= 0 && parts[tIdx + 1]) {
    target = decodeURIComponent(parts.slice(tIdx + 1).join('/'));
    parts.length = tIdx;
  }
  if (parts[0] === 'earth' && parts[1]) {
    const [lat, lon, altTok] = parts[1].split(',');
    const latN = Number(lat);
    const lonN = Number(lon);
    const alt = parseDistance(altTok ?? '1500m');
    if (!isFinite(latN) || !isFinite(lonN) || Math.abs(latN) > 90 || Math.abs(lonN) > 180 || !isFinite(alt))
      return null;
    let heading = 0;
    let pitch = -35;
    const hp = /^h(-?[\d.]+),p(-?[\d.]+)$/.exec(parts[2] ?? '');
    if (hp) {
      heading = Number(hp[1]);
      pitch = Math.max(-90, Math.min(20, Number(hp[2])));
    }
    return { frame: 'earth', lat: latN, lon: lonN, alt: Math.max(alt, 1), heading, pitch, target };
  }
  if (parts[0] === 'space' && parts[1]) {
    const slug = slugify(decodeURIComponent(parts[1]));
    const distance = parseDistance(parts[2] ?? '');
    if (!slug || !isFinite(distance) || distance <= 0) return null;
    const v = /^v(-?[\d.]+),(-?[\d.]+)$/.exec(parts[3] ?? '');
    const view = v ? { lon: Number(v[1]), lat: Math.max(-90, Math.min(90, Number(v[2]))) } : undefined;
    return { frame: 'space', slug, distance, view, target };
  }
  return null;
}

function norm360(d: number): number {
  return ((d % 360) + 360) % 360;
}
