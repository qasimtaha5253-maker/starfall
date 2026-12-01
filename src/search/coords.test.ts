import { describe, expect, it } from 'vitest';
import { formatDec, formatRa, looksLikeSkyCoordinates, parseLatLon, parseRaDec } from './coords';

describe('parseLatLon', () => {
  it('reads decimal pairs', () => {
    expect(parseLatLon('43.65, -79.38')).toEqual({ lat: 43.65, lon: -79.38 });
    expect(parseLatLon('43.65 -79.38')).toEqual({ lat: 43.65, lon: -79.38 });
    expect(parseLatLon('-33.8568,151.2153')).toEqual({ lat: -33.8568, lon: 151.2153 });
  });

  it('reads hemisphere letters and DMS', () => {
    expect(parseLatLon('43.65N 79.38W')).toEqual({ lat: 43.65, lon: -79.38 });
    const dms = parseLatLon(`43°39'0"N 79°22'48"W`)!;
    expect(dms.lat).toBeCloseTo(43.65, 6);
    expect(dms.lon).toBeCloseTo(-79.38, 6);
    const swapped = parseLatLon('79.38W, 43.65N')!;
    expect(swapped).toEqual({ lat: 43.65, lon: -79.38 });
  });

  it('rejects text, out-of-range values and sky notation', () => {
    expect(parseLatLon('Toronto')).toBeNull();
    expect(parseLatLon('95, 10')).toBeNull();
    expect(parseLatLon('10, 190')).toBeNull();
    expect(parseLatLon('05h55m10s +07°24')).toBeNull();
    expect(parseLatLon('NGC 1300')).toBeNull();
  });
});

describe('parseRaDec', () => {
  it('reads h/m/s with a signed declination', () => {
    const b = parseRaDec(`05h55m10s +07°24'`)!;
    expect(b.ra).toBeCloseTo(88.7917, 3);
    expect(b.dec).toBeCloseTo(7.4, 6);
  });

  it('reads colon and space sexagesimal', () => {
    const c = parseRaDec('5:55:10.3 +7:24:25')!;
    expect(c.ra).toBeCloseTo(88.7929, 3);
    expect(c.dec).toBeCloseTo(7.4069, 3);
    const s = parseRaDec('05 55 10 -07 24 25')!;
    expect(s.ra).toBeCloseTo(88.7917, 3);
    expect(s.dec).toBeCloseTo(-7.4069, 3);
  });

  it('reads RA/Dec keywords and decimal degrees', () => {
    const k = parseRaDec('ra 88.79 dec 7.41')!;
    expect(k).toEqual({ ra: 88.79, dec: 7.41 });
    expect(parseRaDec('10.6847 +41.269')).toEqual({ ra: 10.6847, dec: 41.269 });
  });

  it('rejects invalid input', () => {
    expect(parseRaDec('Betelgeuse')).toBeNull();
    expect(parseRaDec('25h00m00s +10')).toBeNull();
    expect(parseRaDec('10h00m +95')).toBeNull();
  });

  it('detects sky notation and formats round trips', () => {
    expect(looksLikeSkyCoordinates('05h55m10s +07')).toBe(true);
    expect(looksLikeSkyCoordinates('ra 10 dec 20')).toBe(true);
    expect(looksLikeSkyCoordinates('43.65, -79.38')).toBe(false);
    expect(formatRa(88.7917)).toBe('05h55m10.0s');
    expect(formatDec(-7.4069)).toBe('−07°24′25″');
  });
});
