/**
 * Street and local place names from OpenStreetMap vector tiles
 * (OpenFreeMap, OpenMapTiles schema), decoded in a worker. Pure helpers here
 * are unit-tested; the loader keeps a small tile cache around the camera.
 */

export interface StreetFeature {
  name: string;
  /** OpenMapTiles road class: motorway, trunk, primary, secondary, tertiary, minor, service, path… */
  cls: string;
  /** Line parts as flat [lon, lat, lon, lat, …]. */
  parts: number[][];
}

export interface PlaceFeature {
  name: string;
  /** city, town, village, suburb, neighbourhood, quarter, hamlet… */
  cls: string;
  lon: number;
  lat: number;
  rank: number;
}

export interface TileFeatures {
  streets: StreetFeature[];
  places: PlaceFeature[];
}

/** A label position along a street. */
export interface StreetAnchor {
  key: string;
  name: string;
  cls: string;
  lon: number;
  lat: number;
  /** A second point a little further along the street (for text direction). */
  lon2: number;
  lat2: number;
  /** Length of the street piece the anchor sits on (m). */
  length: number;
}

export const STREET_ZOOM = 14;

/** Web-Mercator tile fraction → lon/lat (degrees). */
export function tileToLonLat(z: number, x: number, y: number, fx: number, fy: number): [number, number] {
  const n = 2 ** z;
  const lon = ((x + fx) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + fy)) / n))) * 180) / Math.PI;
  return [lon, lat];
}

/** lon/lat → tile x, y (integers) at zoom z. */
export function lonLatToTile(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return [Math.min(n - 1, Math.max(0, x)), Math.min(n - 1, Math.max(0, y))];
}

/** Approximate ground distance (m) between two lon/lat points (equirectangular; fine at street scale). */
export function groundDistance(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const k = Math.PI / 180;
  const x = (lon2 - lon1) * k * Math.cos(((lat1 + lat2) / 2) * k);
  const y = (lat2 - lat1) * k;
  return Math.hypot(x, y) * 6_371_000;
}

const CLASS_RANK: Record<string, number> = {
  motorway: 0,
  trunk: 1,
  primary: 2,
  secondary: 3,
  tertiary: 4,
  minor: 5,
  service: 7,
  track: 8,
  path: 8,
};

export function streetRank(cls: string): number {
  return CLASS_RANK[cls] ?? 6;
}

/**
 * Label anchors for named streets: the middle of each piece longer than
 * `minLength`, and one every `spacing` metres along long pieces; anchors of
 * the same name closer than `spacing` are dropped.
 */
export function streetAnchors(features: StreetFeature[], minLength = 45, spacing = 320): StreetAnchor[] {
  const out: StreetAnchor[] = [];
  const byName = new Map<string, StreetAnchor[]>();
  for (const f of features) {
    for (const flat of f.parts) {
      const n = flat.length / 2;
      const cum = [0];
      for (let i = 1; i < n; i++)
        cum.push(cum[i - 1] + groundDistance(flat[i * 2 - 2], flat[i * 2 - 1], flat[i * 2], flat[i * 2 + 1]));
      const total = cum[n - 1];
      if (total < minLength) continue;
      const count = Math.max(1, Math.floor(total / spacing));
      for (let k = 0; k < count; k++) {
        const target = (total * (k + 0.5)) / count;
        let i = 1;
        while (i < n - 1 && cum[i] < target) i++;
        const t = (target - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
        const lon = flat[i * 2 - 2] + (flat[i * 2] - flat[i * 2 - 2]) * t;
        const lat = flat[i * 2 - 1] + (flat[i * 2 + 1] - flat[i * 2 - 1]) * t;
        const same = byName.get(f.name) ?? [];
        if (same.some((a) => groundDistance(a.lon, a.lat, lon, lat) < spacing * 0.8)) continue;
        const a: StreetAnchor = {
          key: `${f.name}@${lon.toFixed(5)},${lat.toFixed(5)}`,
          name: f.name,
          cls: f.cls,
          lon,
          lat,
          lon2: flat[i * 2],
          lat2: flat[i * 2 + 1],
          length: total,
        };
        same.push(a);
        byName.set(f.name, same);
        out.push(a);
      }
    }
  }
  return out;
}

const TILEJSON = 'https://tiles.openfreemap.org/planet';
const MAX_TILES = 24;

interface CachedTile {
  key: string;
  features: TileFeatures | null;
  loading: boolean;
  used: number;
}

/**
 * Keeps the z14 tiles around a point loaded (3×3) and exposes their street
 * anchors and local places. Network and decoding run in a worker.
 */
export class StreetTileCache {
  private template: Promise<string | null> | null = null;
  private worker: Worker | null = null;
  private readonly tiles = new Map<string, CachedTile>();
  private reqId = 0;
  private readonly pending = new Map<number, string>();
  private version = 0;
  private anchorsVersion = -1;
  private anchorsCache: StreetAnchor[] = [];
  private placesCache: PlaceFeature[] = [];
  /** True once any tile has street data (for the OSM attribution). */
  hasData = false;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./streetWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; data?: TileFeatures; error?: string }>) => {
      const key = this.pending.get(e.data.id);
      this.pending.delete(e.data.id);
      const t = key ? this.tiles.get(key) : undefined;
      if (!t) return;
      t.loading = false;
      t.features = e.data.ok && e.data.data ? e.data.data : { streets: [], places: [] };
      if (e.data.ok) this.hasData = true;
      this.version++;
    };
    this.worker = w;
    return w;
  }

  private tileTemplate(): Promise<string | null> {
    this.template ??= fetch(TILEJSON)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j: { tiles?: string[] }) => j.tiles?.[0] ?? null)
      .catch((e) => {
        console.warn('[starfall] OpenFreeMap tiles unavailable — no street names', e);
        return null;
      });
    return this.template;
  }

  /** Requests the tiles around a point (call every frame while street labels are wanted). */
  request(lon: number, lat: number): void {
    const [cx, cy] = lonLatToTile(lon, lat, STREET_ZOOM);
    const now = performance.now();
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const key = `${x}/${y}`;
        const t = this.tiles.get(key);
        if (t) {
          t.used = now;
          continue;
        }
        const entry: CachedTile = { key, features: null, loading: true, used: now };
        this.tiles.set(key, entry);
        void this.tileTemplate().then((tpl) => {
          if (!tpl) {
            entry.loading = false;
            entry.features = { streets: [], places: [] };
            return;
          }
          const id = ++this.reqId;
          this.pending.set(id, key);
          const url = tpl
            .replace('{z}', String(STREET_ZOOM))
            .replace('{x}', String(x))
            .replace('{y}', String(y));
          this.ensureWorker().postMessage({ id, url, z: STREET_ZOOM, x, y });
        });
      }
    if (this.tiles.size > MAX_TILES) {
      const old = [...this.tiles.values()].filter((t) => !t.loading).sort((a, b) => a.used - b.used);
      for (const t of old.slice(0, this.tiles.size - MAX_TILES)) this.tiles.delete(t.key);
      this.version++;
    }
  }

  /** Street label anchors from all loaded tiles (recomputed when tiles change). */
  anchors(): StreetAnchor[] {
    if (this.anchorsVersion !== this.version) {
      const feats: StreetFeature[] = [];
      const places: PlaceFeature[] = [];
      for (const t of this.tiles.values()) {
        if (t.features) {
          feats.push(...t.features.streets);
          places.push(...t.features.places);
        }
      }
      this.anchorsCache = streetAnchors(feats);
      const seen = new Set<string>();
      this.placesCache = places.filter((p) => !seen.has(p.name) && seen.add(p.name));
      this.anchorsVersion = this.version;
    }
    return this.anchorsCache;
  }

  places(): PlaceFeature[] {
    this.anchors();
    return this.placesCache;
  }

  dispose(): void {
    this.worker?.terminate();
  }
}
