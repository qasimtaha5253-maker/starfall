/**
 * Google Map Tiles API — Street View (session, metadata, tiles), called from
 * the browser with the same key as the Photorealistic 3D Tiles
 * (VITE_GOOGLE_MAPS_API_KEY, Map Tiles API). See
 * https://developers.google.com/maps/documentation/tile/streetview
 */

const BASE = 'https://tile.googleapis.com/v1';

export interface StreetViewLink {
  panoId: string;
  /** Compass heading (deg) toward the linked panorama. */
  heading: number;
  text?: string;
}

export interface PanoMetadata {
  panoId: string;
  lat: number;
  lng: number;
  imageWidth: number;
  imageHeight: number;
  tileWidth: number;
  tileHeight: number;
  /** Compass heading of the panorama centre (deg). */
  heading: number;
  /** Degrees from the panorama's south pole to the horizon (90 = level). */
  tilt: number;
  roll: number;
  date?: string;
  copyright?: string;
  reportProblemLink?: string;
  links: StreetViewLink[];
  imageryType?: string;
  addressComponents?: { longName: string; types: string[] }[];
}

/** Tile grid at a zoom level (0..5): size of the stitched image and tile counts. */
export function tileGrid(
  meta: Pick<PanoMetadata, 'imageWidth' | 'imageHeight' | 'tileWidth' | 'tileHeight'>,
  z: number,
) {
  const scale = 2 ** (z - 5);
  const width = Math.max(1, Math.round(meta.imageWidth * scale));
  const height = Math.max(1, Math.round(meta.imageHeight * scale));
  return {
    width,
    height,
    cols: Math.ceil(width / meta.tileWidth),
    rows: Math.ceil(height / meta.tileHeight),
  };
}

/**
 * Angular extent of tile (x, y) at zoom z, plus the fraction of the tile that
 * holds image (edge tiles are partly empty).
 * Azimuths are compass degrees (image centre = pano heading); elevations in degrees.
 */
export function tileExtent(meta: PanoMetadata, z: number, x: number, y: number) {
  const g = tileGrid(meta, z);
  const x0 = x * meta.tileWidth;
  const y0 = y * meta.tileHeight;
  const x1 = Math.min(g.width, x0 + meta.tileWidth);
  const y1 = Math.min(g.height, y0 + meta.tileHeight);
  const azOf = (px: number) => meta.heading - 180 + (px / g.width) * 360;
  const elOf = (py: number) => 90 - (py / g.height) * 180;
  return {
    az0: azOf(x0),
    az1: azOf(x1),
    el0: elOf(y0),
    el1: elOf(y1),
    uMax: (x1 - x0) / meta.tileWidth,
    vMax: (y1 - y0) / meta.tileHeight,
  };
}

/** Best zoom for a texture budget (largest image width that fits `maxWidth`). */
export function zoomForWidth(
  meta: Pick<PanoMetadata, 'imageWidth' | 'imageHeight' | 'tileWidth' | 'tileHeight'>,
  maxWidth: number,
): number {
  for (let z = 5; z >= 0; z--) if (tileGrid(meta, z).width <= maxWidth) return z;
  return 0;
}

export class StreetViewApi {
  private session: { token: string; expires: number } | null = null;
  private sessionPromise: Promise<string> | null = null;

  constructor(private readonly key: string) {}

  private async token(): Promise<string> {
    if (this.session && this.session.expires > Date.now() + 60_000) return this.session.token;
    this.sessionPromise ??= (async () => {
      const lang = navigator.language || 'en-US';
      const region = (/-([A-Z]{2})$/.exec(lang)?.[1] ?? 'US').toUpperCase();
      const res = await fetch(`${BASE}/createSession?key=${encodeURIComponent(this.key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapType: 'streetview', language: lang, region }),
      });
      if (!res.ok) throw new Error(`Street View session failed (${res.status})`);
      const j = (await res.json()) as { session: string; expiry: string };
      this.session = { token: j.session, expires: Number(j.expiry) * 1000 };
      return j.session;
    })().finally(() => (this.sessionPromise = null));
    return this.sessionPromise;
  }

  private async getMetadata(params: Record<string, string>): Promise<PanoMetadata | null> {
    const session = await this.token();
    const q = new URLSearchParams({ session, key: this.key, ...params });
    const res = await fetch(`${BASE}/streetview/metadata?${q}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Street View metadata failed (${res.status})`);
    const m = (await res.json()) as PanoMetadata;
    if (!m.panoId) return null;
    return { ...m, links: m.links ?? [], tilt: m.tilt ?? 90, roll: m.roll ?? 0, heading: m.heading ?? 0 };
  }

  /** The nearest panorama within `radius` metres, or null. */
  nearest(lat: number, lng: number, radius: number): Promise<PanoMetadata | null> {
    return this.getMetadata({ lat: lat.toFixed(7), lng: lng.toFixed(7), radius: String(Math.round(radius)) });
  }

  byId(panoId: string): Promise<PanoMetadata | null> {
    return this.getMetadata({ panoId });
  }

  async tileUrl(panoId: string, z: number, x: number, y: number): Promise<string> {
    const session = await this.token();
    const q = new URLSearchParams({ session, key: this.key, panoId });
    return `${BASE}/streetview/tiles/${z}/${x}/${y}?${q}`;
  }
}
