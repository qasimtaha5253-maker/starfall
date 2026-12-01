import { describe, expect, it } from 'vitest';
import { tileExtent, tileGrid, zoomForWidth, type PanoMetadata } from './streetViewApi';

// Documented example: 13312 × 6656 panorama, 512-px tiles.
const META: PanoMetadata = {
  panoId: 'x',
  lat: 0,
  lng: 0,
  imageWidth: 13312,
  imageHeight: 6656,
  tileWidth: 512,
  tileHeight: 512,
  heading: 94.35,
  tilt: 88.4,
  roll: 1.7,
  links: [],
};

describe('Street View tile grid', () => {
  it('matches the documented zoom levels', () => {
    expect(tileGrid(META, 5)).toEqual({ width: 13312, height: 6656, cols: 26, rows: 13 });
    expect(tileGrid(META, 3)).toEqual({ width: 3328, height: 1664, cols: 7, rows: 4 });
    expect(tileGrid(META, 2)).toEqual({ width: 1664, height: 832, cols: 4, rows: 2 });
    expect(tileGrid(META, 0).cols).toBe(1);
  });

  it('maps tiles to compass azimuth / elevation with partial edge tiles', () => {
    const first = tileExtent(META, 3, 0, 0);
    expect(first.az0).toBeCloseTo(94.35 - 180, 6);
    expect(first.el0).toBe(90);
    expect(first.uMax).toBe(1);
    const last = tileExtent(META, 3, 6, 3);
    expect(last.az1).toBeCloseTo(94.35 + 180, 6);
    expect(last.el1).toBeCloseTo(-90, 6);
    expect(last.uMax).toBeCloseTo((3328 - 6 * 512) / 512, 6);
    expect(last.vMax).toBeCloseTo((1664 - 3 * 512) / 512, 6);
    // The image centre column faces the panorama heading.
    const mid = tileExtent(META, 1, 1, 0);
    expect(mid.az0).toBeCloseTo(94.35 - 180 + (512 / 832) * 360, 6);
  });

  it('picks the largest zoom that fits a texture budget', () => {
    expect(zoomForWidth(META, 4096)).toBe(3);
    expect(zoomForWidth(META, 8192)).toBe(4);
    expect(zoomForWidth(META, 16384)).toBe(5);
  });
});
