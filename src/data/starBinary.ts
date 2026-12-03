/** Decoded star catalogue arrays (see scripts/build-stars.mjs). */
export interface StarArrays {
  count: number;
  /** Galactic xyz relative to the Sun, light-years. */
  positions: Float32Array;
  absMag: Float32Array;
  /** Linear RGB. */
  colors: Float32Array;
  /** bit0 = Sun, bit1 = named, bit2 = radial velocity known. */
  flags: Uint8Array;
  /** Velocity relative to the Sun, galactic, light-years per year (3 per star; zeros in v1 files). */
  velocities: Float32Array;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export function parseStarBinary(buf: ArrayBuffer): StarArrays {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== 'SFST') throw new Error('Not a Starfall star file');
  const version = dv.getUint32(4, true);
  const count = dv.getUint32(8, true);
  const stride = dv.getUint32(12, true);
  const velocities = new Float32Array(count * 3);
  const positions = new Float32Array(count * 3);
  const absMag = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const flags = new Uint8Array(count);
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) lut[i] = srgbToLinear(i / 255);
  for (let i = 0; i < count; i++) {
    const o = 16 + i * stride;
    positions[i * 3] = dv.getFloat32(o, true);
    positions[i * 3 + 1] = dv.getFloat32(o + 4, true);
    positions[i * 3 + 2] = dv.getFloat32(o + 8, true);
    absMag[i] = dv.getFloat32(o + 12, true);
    colors[i * 3] = lut[dv.getUint8(o + 16)];
    colors[i * 3 + 1] = lut[dv.getUint8(o + 17)];
    colors[i * 3 + 2] = lut[dv.getUint8(o + 18)];
    flags[i] = dv.getUint8(o + 19);
    if (version >= 2) {
      velocities[i * 3] = dv.getFloat32(o + 20, true);
      velocities[i * 3 + 1] = dv.getFloat32(o + 24, true);
      velocities[i * 3 + 2] = dv.getFloat32(o + 28, true);
    }
  }
  return { count, positions, absMag, colors, flags, velocities };
}
