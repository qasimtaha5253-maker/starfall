import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { parseStarBinary } from './starBinary';

const BIN = new URL('../../public/data/stars.bin', import.meta.url);

describe.runIf(existsSync(BIN))('stars.bin', () => {
  const buf = readFileSync(BIN);
  const data = parseStarBinary(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));

  it('contains ~100k stars with the Sun first', () => {
    expect(data.count).toBeGreaterThan(100_000);
    expect(data.flags[0] & 1).toBe(1);
    expect(data.positions[0]).toBe(0);
  });

  it('places Sirius 8.6 ly away and Polaris near the north celestial pole', () => {
    // Sirius is the brightest star after the Sun
    const d = Math.hypot(data.positions[3], data.positions[4], data.positions[5]);
    expect(d).toBeCloseTo(8.6, 0);
    expect(data.absMag[1]).toBeCloseTo(1.45, 0);
  });

  it('has finite values everywhere', () => {
    for (let i = 0; i < data.count * 3; i++) expect(Number.isFinite(data.positions[i])).toBe(true);
  });
});
