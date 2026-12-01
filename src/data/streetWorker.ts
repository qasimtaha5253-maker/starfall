/// <reference lib="webworker" />
/**
 * Fetches one OpenMapTiles vector tile (OpenFreeMap) and extracts named
 * streets (`transportation_name`) and local place names (`place`) as lon/lat,
 * off the main thread.
 */
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { tileToLonLat, type TileFeatures } from './streetTiles';

interface Request {
  id: number;
  url: string;
  z: number;
  x: number;
  y: number;
}

self.onmessage = async (e: MessageEvent<Request>) => {
  const { id, url, z, x, y } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`tile ${res.status}`);
    const tile = new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer())));
    const out: TileFeatures = { streets: [], places: [] };
    const roads = tile.layers.transportation_name;
    if (roads) {
      for (let i = 0; i < roads.length; i++) {
        const f = roads.feature(i);
        const name = f.properties.name;
        if (typeof name !== 'string' || !name) continue;
        const parts: number[][] = [];
        for (const ring of f.loadGeometry()) {
          const flat: number[] = [];
          for (const p of ring) {
            const [lon, lat] = tileToLonLat(z, x, y, p.x / f.extent, p.y / f.extent);
            flat.push(lon, lat);
          }
          if (flat.length >= 4) parts.push(flat);
        }
        if (parts.length) out.streets.push({ name, cls: String(f.properties.class ?? ''), parts });
      }
    }
    const places = tile.layers.place;
    if (places) {
      for (let i = 0; i < places.length; i++) {
        const f = places.feature(i);
        const name = f.properties.name;
        const cls = String(f.properties.class ?? '');
        if (typeof name !== 'string' || !name) continue;
        const pt = f.loadGeometry()[0]?.[0];
        if (!pt) continue;
        const [lon, lat] = tileToLonLat(z, x, y, pt.x / f.extent, pt.y / f.extent);
        out.places.push({ name, cls, lon, lat, rank: Number(f.properties.rank ?? 10) });
      }
    }
    self.postMessage({ id, ok: true, data: out });
  } catch (err) {
    self.postMessage({ id, ok: false, error: (err as Error).message });
  }
};
