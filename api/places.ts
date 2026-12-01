/**
 * /api/places — server-side proxy for Google Places API (New), so the Places
 * key (GOOGLE_PLACES_API_KEY) never reaches the browser.
 *
 *   GET /api/places?q=…[&lat=&lng=][&session=][&lang=]   Autocomplete (New) suggestions
 *   GET /api/places?id=PLACE_ID[&session=][&lang=]        Place Details (New) for a suggestion
 *   GET /api/places?text=…[&lat=&lng=][&lang=]             Text Search (New)
 *
 * Responses are normalised (see the exported types). Each instance applies a
 * simple per-IP rate limit. Results are only cached briefly in the browser:
 * Places content may not be cached by intermediaries.
 *
 * Self-contained on purpose (no relative imports): Vercel compiles each
 * function on its own.
 */

export type PlaceKind =
  | 'country'
  | 'region'
  | 'city'
  | 'neighbourhood'
  | 'postcode'
  | 'street'
  | 'address'
  | 'landmark'
  | 'natural'
  | 'business'
  | 'place';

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
  viewport: { south: number; west: number; north: number; east: number } | null;
  kind: PlaceKind;
  typeLabel: string;
}

const PLACES = 'https://places.googleapis.com/v1';
const DETAIL_FIELDS =
  'id,displayName,formattedAddress,location,viewport,types,primaryType,primaryTypeDisplayName';
const TEXT_FIELDS = DETAIL_FIELDS.split(',')
  .map((f) => `places.${f}`)
  .join(',');

const LANDMARK_TYPES = new Set([
  'tourist_attraction',
  'historical_landmark',
  'historical_place',
  'monument',
  'museum',
  'art_gallery',
  'church',
  'place_of_worship',
  'hindu_temple',
  'mosque',
  'synagogue',
  'stadium',
  'arena',
  'amusement_park',
  'zoo',
  'aquarium',
  'park',
  'national_park',
  'state_park',
  'botanical_garden',
  'university',
  'airport',
  'international_airport',
  'city_hall',
  'courthouse',
  'library',
  'castle',
  'bridge',
  'plaza',
  'observation_deck',
  'cultural_landmark',
  'performing_arts_theater',
  'opera_house',
  'concert_hall',
  'train_station',
  'transit_station',
]);

const KIND_LABELS: Record<PlaceKind, string> = {
  country: 'Country',
  region: 'Region',
  city: 'City',
  neighbourhood: 'Neighbourhood',
  postcode: 'Postcode',
  street: 'Street',
  address: 'Address',
  landmark: 'Landmark',
  natural: 'Nature',
  business: 'Business',
  place: 'Place',
};

/** Google place types → a coarse kind used for labels and camera framing. */
export function classifyPlace(types: string[] = [], primaryType?: string): PlaceKind {
  const t = new Set(types);
  if (primaryType) t.add(primaryType);
  if (t.has('country')) return 'country';
  if (
    t.has('administrative_area_level_1') ||
    t.has('administrative_area_level_2') ||
    t.has('colloquial_area')
  )
    return 'region';
  if (t.has('locality') || t.has('postal_town') || t.has('administrative_area_level_3')) return 'city';
  if (
    t.has('sublocality') ||
    t.has('sublocality_level_1') ||
    t.has('neighborhood') ||
    t.has('administrative_area_level_4')
  )
    return 'neighbourhood';
  if (t.has('postal_code')) return 'postcode';
  if (t.has('street_address') || t.has('premise') || t.has('subpremise') || t.has('plus_code'))
    return 'address';
  if (t.has('route') || t.has('intersection')) return 'street';
  if (t.has('natural_feature') || t.has('mountain_peak') || t.has('beach') || t.has('island'))
    return 'natural';
  for (const x of t) if (LANDMARK_TYPES.has(x)) return 'landmark';
  if (t.has('establishment') || t.has('point_of_interest') || t.has('store') || t.has('food'))
    return 'business';
  if (t.has('geocode') || t.has('political')) return 'place';
  return 'place';
}

export function kindLabel(kind: PlaceKind, primaryTypeDisplayName?: string): string {
  if (kind === 'business' && primaryTypeDisplayName) return primaryTypeDisplayName;
  return KIND_LABELS[kind];
}

interface GoogleLatLng {
  latitude?: number;
  longitude?: number;
}

interface GooglePlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: GoogleLatLng;
  viewport?: { low?: GoogleLatLng; high?: GoogleLatLng };
  types?: string[];
  primaryType?: string;
  primaryTypeDisplayName?: { text?: string };
}

export function normalisePlace(p: GooglePlace): PlaceDetails | null {
  const lat = p.location?.latitude;
  const lon = p.location?.longitude;
  if (!p.id || typeof lat !== 'number' || typeof lon !== 'number') return null;
  const kind = classifyPlace(p.types, p.primaryType);
  const lo = p.viewport?.low;
  const hi = p.viewport?.high;
  const viewport =
    lo && hi && [lo.latitude, lo.longitude, hi.latitude, hi.longitude].every((v) => typeof v === 'number')
      ? { south: lo.latitude!, west: lo.longitude!, north: hi.latitude!, east: hi.longitude! }
      : null;
  return {
    id: p.id,
    name: p.displayName?.text ?? p.formattedAddress ?? 'Place',
    address: p.formattedAddress ?? '',
    lat,
    lon,
    viewport,
    kind,
    typeLabel: kindLabel(kind, p.primaryTypeDisplayName?.text),
  };
}

interface GoogleSuggestion {
  placePrediction?: {
    placeId?: string;
    text?: { text?: string };
    structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } };
    types?: string[];
  };
}

export function normaliseSuggestions(json: { suggestions?: GoogleSuggestion[] }): PlaceSuggestion[] {
  const out: PlaceSuggestion[] = [];
  for (const s of json.suggestions ?? []) {
    const p = s.placePrediction;
    if (!p?.placeId) continue;
    const kind = classifyPlace(p.types);
    out.push({
      placeId: p.placeId,
      main: p.structuredFormat?.mainText?.text ?? p.text?.text ?? '',
      secondary: p.structuredFormat?.secondaryText?.text ?? '',
      kind,
      typeLabel: kindLabel(kind),
    });
  }
  return out;
}

// --- tiny per-instance rate limiter -------------------------------------------------
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 120;
const hits = new Map<string, { n: number; reset: number }>();

export function rateLimited(ip: string, now = Date.now()): boolean {
  const h = hits.get(ip);
  if (!h || h.reset < now) {
    hits.set(ip, { n: 1, reset: now + WINDOW_MS });
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return false;
  }
  h.n++;
  return h.n > MAX_PER_WINDOW;
}

function json(body: unknown, status = 200, cache = 'private, max-age=300'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  });
}

const SESSION_RE = /^[A-Za-z0-9_-]{1,36}$/;

function locationBias(lat: string | null, lng: string | null) {
  const la = Number(lat);
  const lo = Number(lng);
  if (lat === null || lng === null || !Number.isFinite(la) || !Number.isFinite(lo)) return undefined;
  if (Math.abs(la) > 90 || Math.abs(lo) > 180) return undefined;
  return { circle: { center: { latitude: la, longitude: lo }, radius: 50_000 } };
}

export async function handlePlaces(request: Request, key: string | undefined): Promise<Response> {
  if (!key) return json({ error: 'Places search is not configured' }, 501, 'no-store');
  const url = new URL(request.url);
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return json({ error: 'Too many requests' }, 429, 'no-store');

  const q = url.searchParams.get('q');
  const id = url.searchParams.get('id');
  const text = url.searchParams.get('text');
  const session = url.searchParams.get('session');
  const sessionToken = session && SESSION_RE.test(session) ? session : undefined;
  const lang = (url.searchParams.get('lang') ?? 'en').slice(0, 12).replace(/[^A-Za-z-]/g, '') || 'en';
  const bias = locationBias(url.searchParams.get('lat'), url.searchParams.get('lng'));
  const headers = { 'content-type': 'application/json', 'X-Goog-Api-Key': key };

  try {
    if (q !== null) {
      const input = q.trim().slice(0, 200);
      if (input.length < 2) return json({ suggestions: [] });
      const res = await fetch(`${PLACES}/places:autocomplete`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ input, sessionToken, languageCode: lang, locationBias: bias }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return json({ error: `Places autocomplete failed (${res.status})` }, 502, 'no-store');
      return json({ suggestions: normaliseSuggestions(await res.json()) });
    }
    if (id !== null) {
      if (!/^[A-Za-z0-9_-]{1,512}$/.test(id)) return json({ error: 'Bad place id' }, 400, 'no-store');
      const params = new URLSearchParams({ languageCode: lang });
      if (sessionToken) params.set('sessionToken', sessionToken);
      const res = await fetch(`${PLACES}/places/${id}?${params}`, {
        headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': DETAIL_FIELDS },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return json({ error: `Place details failed (${res.status})` }, 502, 'no-store');
      const place = normalisePlace(await res.json());
      return place ? json({ place }) : json({ error: 'Place has no location' }, 404, 'no-store');
    }
    if (text !== null) {
      const textQuery = text.trim().slice(0, 200);
      if (textQuery.length < 2) return json({ results: [] });
      const res = await fetch(`${PLACES}/places:searchText`, {
        method: 'POST',
        headers: { ...headers, 'X-Goog-FieldMask': TEXT_FIELDS },
        body: JSON.stringify({ textQuery, pageSize: 6, languageCode: lang, locationBias: bias }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return json({ error: `Places text search failed (${res.status})` }, 502, 'no-store');
      const j = (await res.json()) as { places?: GooglePlace[] };
      return json({ results: (j.places ?? []).map(normalisePlace).filter(Boolean) });
    }
    return json({ error: 'Use ?q=, ?id= or ?text=' }, 400, 'no-store');
  } catch (e) {
    return json({ error: `Places request failed: ${(e as Error).name}` }, 504, 'no-store');
  }
}

export function GET(request: Request): Promise<Response> {
  return handlePlaces(request, process.env.GOOGLE_PLACES_API_KEY);
}
