import { describe, expect, it } from 'vitest';
import { groundDistance, lonLatToTile, streetAnchors, tileToLonLat } from './streetTiles';

describe('street tiles', () => {
  it('converts between lon/lat and Web-Mercator tiles', () => {
    const [x, y] = lonLatToTile(-79.8775, 43.5183, 14);
    const [lon, lat] = tileToLonLat(14, x, y, 0, 0);
    expect(lon).toBeLessThanOrEqual(-79.8775);
    expect(lat).toBeGreaterThanOrEqual(43.5183);
    const [lon2, lat2] = tileToLonLat(14, x, y, 1, 1);
    expect(lon2).toBeGreaterThan(-79.8775);
    expect(lat2).toBeLessThan(43.5183);
    expect(groundDistance(lon, lat, lon2, lat)).toBeGreaterThan(1500);
    expect(groundDistance(lon, lat, lon2, lat)).toBeLessThan(2000);
  });

  it('places anchors along named streets and drops near duplicates', () => {
    const main = { name: 'Main St', cls: 'secondary', parts: [[-79.9, 43.5, -79.89, 43.5]] }; // ~806 m
    const dup = { name: 'Main St', cls: 'secondary', parts: [[-79.8999, 43.5001, -79.8981, 43.5001]] };
    const tiny = { name: 'Lane', cls: 'service', parts: [[-79.9, 43.5, -79.9001, 43.5]] }; // ~8 m
    const anchors = streetAnchors([main, dup, tiny]);
    expect(anchors.filter((a) => a.name === 'Lane')).toHaveLength(0);
    const mainAnchors = anchors.filter((a) => a.name === 'Main St');
    expect(mainAnchors).toHaveLength(2);
    for (const a of mainAnchors) {
      expect(a.lat).toBeCloseTo(43.5, 3);
      expect(a.lon2).toBeGreaterThan(a.lon);
    }
  });
});
