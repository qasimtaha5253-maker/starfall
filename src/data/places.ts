/**
 * Earth place search for the browser. Uses the `/api/places` Vercel function
 * (Google Places API (New) Autocomplete + Place Details + Text Search with a
 * server-side key) and falls back to OpenStreetMap Nominatim, respecting its
 * usage policy: debounced by the caller, at most one request per second,
 * cached, and sent from the browser with its Referer.
 */
import { osmKind, KIND_LABEL, type PlaceKind, type Viewport } from '../search/placeFraming';

export interface PlaceSuggestion {
  placeId: string;
  main: string;
  secondary: string;
  kind: PlaceKind;
  typeLabel: string;
}

export interface PlaceDetails {
  id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  viewport: Viewport | null;
  kind: PlaceKind;
  typeLabel: string;
  source: 'google' | 'osm';
}

/** Which backend answers: Google via /api/places, or OSM when the function is absent (local dev). */
let backend: 'unknown' | 'google' | 'osm' = 'unknown';
let lastNominatim = 0;
const osmCache = new Map<string, PlaceDetails[]>();

export function placesBackend(): 'unknown' | 'google' | 'osm' {
  return backend;
}

/** A fresh Autocomplete session token (billing groups suggestions + one details call). */
export function newSessionToken(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function api<T>(params: URLSearchParams, signal?: AbortSignal): Promise<T | null> {
  const res = await fetch(`/api/places?${params}`, { signal });
  const ct = res.headers.get('content-type') ?? '';
  // 404/405 or an HTML SPA fallback: no function deployed (local dev). 501: no key configured.
  if (res.status === 404 || res.status === 405 || res.status === 501 || !ct.includes('json')) {
    backend = 'osm';
    return null;
  }
  if (!res.ok) throw new Error(`places ${res.status}`);
  backend = 'google';
  return (await res.json()) as T;
}

function bias(params: URLSearchParams, near?: { lat: number; lon: number } | null) {
  if (near) {
    params.set('lat', near.lat.toFixed(4));
    params.set('lng', near.lon.toFixed(4));
  }
  params.set('lang', (navigator.language || 'en').slice(0, 12));
}

/** As-you-type suggestions. Returns null when Google is unavailable (use {@link searchOsm}). */
export async function autocompletePlaces(
  q: string,
  session: string,
  near?: { lat: number; lon: number } | null,
  signal?: AbortSignal,
): Promise<PlaceSuggestion[] | null> {
  if (backend === 'osm') return null;
  const params = new URLSearchParams({ q, session });
  bias(params, near);
  const j = await api<{ suggestions: PlaceSuggestion[] }>(params, signal);
  return j ? j.suggestions : null;
}

/** Details (location + viewport) for a suggestion; ends the Autocomplete session. */
export async function placeDetails(placeId: string, session?: string): Promise<PlaceDetails> {
  const params = new URLSearchParams({ id: placeId });
  if (session) params.set('session', session);
  bias(params, null);
  const j = await api<{ place: Omit<PlaceDetails, 'source'> }>(params);
  if (!j) throw new Error('Place search is unavailable');
  return { ...j.place, source: 'google' };
}

/** Full-text search (used when Enter is pressed without picking a suggestion). */
export async function textSearchPlaces(
  q: string,
  near?: { lat: number; lon: number } | null,
  signal?: AbortSignal,
): Promise<PlaceDetails[]> {
  if (backend !== 'osm') {
    const params = new URLSearchParams({ text: q });
    bias(params, near);
    const j = await api<{ results: Omit<PlaceDetails, 'source'>[] }>(params, signal);
    if (j) return j.results.map((r) => ({ ...r, source: 'google' as const }));
  }
  return searchOsm(q, signal);
}

/** OpenStreetMap Nominatim fallback (≤ 1 request/s, cached). */
export async function searchOsm(q: string, signal?: AbortSignal): Promise<PlaceDetails[]> {
  const key = q.trim().toLowerCase();
  if (key.length < 3) return [];
  const hit = osmCache.get(key);
  if (hit) return hit;
  const wait = Math.max(0, lastNominatim + 1100 - Date.now());
  if (wait) await new Promise((r) => setTimeout(r, wait));
  if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
  lastNominatim = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`;
  const res = await fetch(url, { signal, headers: { 'Accept-Language': navigator.language || 'en' } });
  if (!res.ok) throw new Error(`nominatim ${res.status}`);
  const rows = (await res.json()) as Array<{
    place_id: number;
    display_name: string;
    name?: string;
    lat: string;
    lon: string;
    category?: string;
    type?: string;
    addresstype?: string;
    boundingbox?: [string, string, string, string];
  }>;
  const out = rows.map((r): PlaceDetails => {
    const bb = r.boundingbox?.map(Number);
    const kind = osmKind(r.addresstype, r.category, r.type);
    return {
      id: `osm:${r.place_id}`,
      name: r.name || r.display_name.split(',')[0],
      address: r.display_name,
      lat: Number(r.lat),
      lon: Number(r.lon),
      viewport: bb ? { south: bb[0], north: bb[1], west: bb[2], east: bb[3] } : null,
      kind,
      typeLabel: KIND_LABEL[kind],
      source: 'osm',
    };
  });
  osmCache.set(key, out);
  return out;
}
