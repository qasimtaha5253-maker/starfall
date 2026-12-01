/**
 * How to frame an Earth search result: country → wide, city → mid,
 * street/address → close to the ground. Pure (unit-tested).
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
  | 'place'
  | 'coordinates';

export interface Viewport {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Framing {
  /** Camera distance from the place (m, along the view direction). */
  distance: number;
  /** Degrees, −90 = straight down. */
  pitch: number;
}

/** Diagonal size (m) of a lat/lon box. */
export function viewportSize(v: Viewport): number {
  const midLat = ((v.south + v.north) / 2) * (Math.PI / 180);
  let dLon = v.east - v.west;
  if (dLon < 0) dLon += 360; // crosses the antimeridian
  const dy = Math.abs(v.north - v.south) * 111_320;
  const dx = dLon * 111_320 * Math.cos(midLat);
  return Math.hypot(dx, dy);
}

const RANGES: Record<PlaceKind, { min: number; max: number; fallback: number; pitch: number }> = {
  country: { min: 900_000, max: 9_000_000, fallback: 3_500_000, pitch: -90 },
  region: { min: 120_000, max: 3_000_000, fallback: 600_000, pitch: -80 },
  city: { min: 9_000, max: 140_000, fallback: 30_000, pitch: -55 },
  neighbourhood: { min: 1_800, max: 12_000, fallback: 4_000, pitch: -45 },
  postcode: { min: 1_500, max: 10_000, fallback: 3_000, pitch: -50 },
  natural: { min: 2_000, max: 400_000, fallback: 15_000, pitch: -40 },
  landmark: { min: 450, max: 4_000, fallback: 900, pitch: -30 },
  street: { min: 350, max: 1_600, fallback: 600, pitch: -38 },
  address: { min: 140, max: 320, fallback: 220, pitch: -32 },
  business: { min: 160, max: 450, fallback: 260, pitch: -32 },
  place: { min: 600, max: 60_000, fallback: 3_000, pitch: -45 },
  coordinates: { min: 1_500, max: 1_500, fallback: 1_500, pitch: -45 },
};

export function placeFraming(kind: PlaceKind, viewport?: Viewport | null): Framing {
  const r = RANGES[kind] ?? RANGES.place;
  const fromViewport = viewport ? viewportSize(viewport) * 1.25 : r.fallback;
  const distance = Math.min(
    r.max,
    Math.max(r.min, Number.isFinite(fromViewport) ? fromViewport : r.fallback),
  );
  return { distance, pitch: r.pitch };
}

/** OpenStreetMap Nominatim `addresstype`/`type` → the same kinds (fallback search). */
export function osmKind(addresstype?: string, cls?: string, type?: string): PlaceKind {
  const t = addresstype ?? type ?? '';
  if (t === 'country') return 'country';
  if (['state', 'province', 'region', 'county', 'state_district'].includes(t)) return 'region';
  if (['city', 'town', 'village', 'municipality', 'hamlet'].includes(t)) return 'city';
  if (['suburb', 'neighbourhood', 'quarter', 'city_district', 'borough'].includes(t)) return 'neighbourhood';
  if (t === 'postcode') return 'postcode';
  if (t === 'road' || cls === 'highway') return 'street';
  if (['house', 'building', 'house_number'].includes(t) || cls === 'building') return 'address';
  if (cls === 'natural' || cls === 'waterway' || t === 'peak') return 'natural';
  if (cls === 'tourism' || cls === 'historic' || cls === 'leisure') return 'landmark';
  if (cls === 'amenity' || cls === 'shop' || cls === 'office') return 'business';
  return 'place';
}

export const KIND_LABEL: Record<PlaceKind, string> = {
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
  coordinates: 'Coordinates',
};

/** Whether a Wikipedia summary is worth fetching for this kind of place. */
export function hasWikiArticle(kind: PlaceKind): boolean {
  return ['country', 'region', 'city', 'neighbourhood', 'landmark', 'natural'].includes(kind);
}
