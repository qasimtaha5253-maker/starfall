import { describe, expect, it } from 'vitest';
import { osmKind, placeFraming, viewportSize } from './placeFraming';

describe('place framing', () => {
  it('frames countries wide, cities mid and addresses close', () => {
    const canada = placeFraming('country', { south: 41.7, west: -141, north: 83.1, east: -52.6 });
    const milton = placeFraming('city', { south: 43.45, west: -80.0, north: 43.6, east: -79.75 });
    const address = placeFraming('address', {
      south: 43.5101,
      west: -79.8801,
      north: 43.5113,
      east: -79.8786,
    });
    expect(canada.distance).toBeGreaterThan(2_000_000);
    expect(canada.pitch).toBe(-90);
    expect(milton.distance).toBeGreaterThan(9_000);
    expect(milton.distance).toBeLessThan(140_000);
    expect(address.distance).toBeLessThanOrEqual(320);
    expect(address.pitch).toBeGreaterThan(-40);
  });

  it('falls back when there is no viewport and handles the antimeridian', () => {
    expect(placeFraming('street').distance).toBe(600);
    const fiji = viewportSize({ south: -21, west: 177, north: -12, east: -178 });
    expect(fiji).toBeLessThan(2_000_000);
  });

  it('maps OSM address types', () => {
    expect(osmKind('city')).toBe('city');
    expect(osmKind('road')).toBe('street');
    expect(osmKind(undefined, 'building', 'yes')).toBe('address');
    expect(osmKind('country')).toBe('country');
  });
});
