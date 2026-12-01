/**
 * Loaders for the Natural Earth overlay data built by scripts/build-earth.mjs.
 */

export const LINE_COAST = 0;
export const LINE_COUNTRY = 1;
export const LINE_STATE = 2;

export interface EarthLines {
  /** Number of points per line. */
  counts: Uint32Array;
  /** Line type per line (0 coast, 1 country border, 2 state/province border). */
  types: Uint8Array;
  /** lon, lat pairs in degrees, all lines concatenated. */
  lonLat: Float32Array;
}

/** Decodes earth-lines.bin (version 2: int16 deltas in 1e-4°). */
export function decodeEarthLines(buf: ArrayBuffer): EarthLines {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'SFEL' || dv.getUint32(4, true) !== 2) throw new Error('Unsupported earth-lines.bin');
  const n = dv.getUint32(8, true);
  const pointCount = dv.getUint32(12, true);
  const counts = new Uint32Array(buf.slice(16, 16 + n * 4));
  const types = new Uint8Array(buf.slice(16 + n * 4, 16 + n * 5));
  let o = 16 + n * 4 + Math.ceil(n / 4) * 4;
  const firsts = o;
  o += n * 8;
  const lonLat = new Float32Array(pointCount * 2);
  let p = 0;
  for (let l = 0; l < n; l++) {
    let x = dv.getInt32(firsts + l * 8, true);
    let y = dv.getInt32(firsts + l * 8 + 4, true);
    lonLat[p++] = x / 1e4;
    lonLat[p++] = y / 1e4;
    for (let i = 1; i < counts[l]; i++) {
      x += dv.getInt16(o, true);
      y += dv.getInt16(o + 2, true);
      o += 4;
      lonLat[p++] = x / 1e4;
      lonLat[p++] = y / 1e4;
    }
  }
  return { counts, types, lonLat };
}

/** [name, lat, lon, minLabel, maxLabel] */
export type CountryLabel = [string, number, number, number, number];
/** [name, lat, lon, scalerank, country] */
export type StateLabel = [string, number, number, number, string];
/** [name, lat, lon, minZoom, population, capital (2 national, 1 regional, 0)] */
export type CityLabel = [string, number, number, number, number, number];

export interface EarthLabels {
  countries: CountryLabel[];
  states: StateLabel[];
  cities: CityLabel[];
}
