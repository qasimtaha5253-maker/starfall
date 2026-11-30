/**
 * Earth place search. Uses the `/api/places` Vercel function (Google Places
 * API (New) Text Search, server-side key) and falls back to OpenStreetMap
 * Nominatim — respecting its usage policy: debounced by the caller, at most one
 * request per second, cached, and sent from the browser with its Referer.
 */
export interface PlaceResult {
  name: string;
  address?: string;
  lat: number;
  lon: number;
  /** Suggested camera altitude (m) from the place's extent. */
  alt: number;
  source: 'google' | 'osm';
}

let backend: 'unknown' | 'google' | 'osm' = 'unknown';
const cache = new Map<string, PlaceResult[]>();
let lastNominatim = 0;

/** Camera altitude for a lat/lon bounding box (degrees). */
export function altitudeForExtent(south: number, north: number, west: number, east: number): number {
  const midLat = ((south + north) / 2) * (Math.PI / 180);
  const dy = Math.abs(north - south) * 111_320;
  const dx = Math.abs(east - west) * 111_320 * Math.cos(midLat);
  const size = Math.hypot(dx, dy);
  return Math.min(Math.max(size * 1.2, 700), 8_000_000);
}

async function viaApi(q: string, signal?: AbortSignal): Promise<PlaceResult[] | null> {
  const res = await fetch(`/api/places?q=${encodeURIComponent(q)}`, { signal });
  if (res.status === 404 || res.status === 501 || res.status === 405) return null;
  if (!res.ok) throw new Error(`places ${res.status}`);
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('json')) return null; // e.g. dev server SPA fallback
  const j = (await res.json()) as { results?: PlaceResult[] };
  return j.results ?? [];
}

async function viaNominatim(q: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const wait = Math.max(0, lastNominatim + 1100 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  lastNominatim = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { signal, headers: { 'Accept-Language': navigator.language || 'en' } });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const rows = (await res.json()) as Array<{
    display_name: string;
    name?: string;
    lat: string;
    lon: string;
    boundingbox?: [string, string, string, string];
  }>;
  return rows.map((r) => {
    const bb = r.boundingbox?.map(Number);
    return {
      name: r.name || r.display_name.split(',')[0],
      address: r.display_name,
      lat: Number(r.lat),
      lon: Number(r.lon),
      alt: bb ? altitudeForExtent(bb[0], bb[1], bb[2], bb[3]) : 1500,
      source: 'osm' as const,
    };
  });
}

export async function searchPlaces(q: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const key = q.trim().toLowerCase();
  if (key.length < 3) return [];
  const hit = cache.get(key);
  if (hit) return hit;
  let results: PlaceResult[] | null = null;
  if (backend !== 'osm') {
    try {
      results = await viaApi(q, signal);
      backend = results ? 'google' : 'osm';
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      backend = 'osm';
    }
  }
  if (!results) results = await viaNominatim(q, signal);
  cache.set(key, results);
  return results;
}
