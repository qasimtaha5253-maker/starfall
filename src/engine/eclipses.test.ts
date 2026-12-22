import { describe, expect, it } from 'vitest';
import { MakeTime } from 'astronomy-engine';
import {
  eclipsesAfter,
  eclipsesBefore,
  eclipseTitle,
  formatDuration,
  solarEclipseViewpoint,
} from './eclipses';
import { Universe } from './Universe';

const T = Date.UTC(2026, 0, 1);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe('eclipse list', () => {
  it('lists the real eclipses of 2026–2027 in order', () => {
    const l = eclipsesAfter(T, 9);
    expect(l.map((e) => `${day(e.peak)} ${e.kind} ${e.body}`)).toEqual([
      '2026-02-17 annular solar',
      '2026-03-03 total lunar',
      '2026-08-12 total solar',
      '2026-08-28 partial lunar',
      '2027-02-06 annular solar',
      '2027-02-20 penumbral lunar',
      '2027-07-18 penumbral lunar',
      '2027-08-02 total solar',
      '2027-08-17 penumbral lunar',
    ]);
  });

  it('gives the published durations and contacts for 2 Aug 2027', () => {
    const e = eclipsesAfter(Date.UTC(2027, 6, 25), 1, 'solar')[0];
    // NASA: greatest eclipse 10:06:50 TD, totality 6 min 23 s, penumbra 07:30–12:44 UT.
    expect(Math.abs(e.centralSeconds - 383)).toBeLessThan(5);
    expect(Math.abs(e.start - Date.UTC(2027, 7, 2, 7, 30))).toBeLessThan(3 * 60_000);
    expect(Math.abs(e.end - Date.UTC(2027, 7, 2, 12, 44))).toBeLessThan(3 * 60_000);
    expect(eclipseTitle(e)).toBe('Total solar eclipse');
  });

  it('keeps an eclipse in progress, drops one that is over, and filters', () => {
    const [s] = eclipsesAfter(T, 1, 'solar');
    expect(eclipsesAfter(s.end - 60_000, 1, 'solar')[0].peak).toBe(s.peak);
    expect(eclipsesAfter(s.end + 60_000, 1, 'solar')[0].peak).toBeGreaterThan(s.peak);
    expect(eclipsesAfter(T, 6, 'lunar').every((e) => e.body === 'lunar')).toBe(true);
  });

  it('pages backwards without gaps', () => {
    const l = eclipsesAfter(T, 12);
    expect(eclipsesBefore(l[8].peak, 8).map((e) => e.peak)).toEqual(l.slice(0, 8).map((e) => e.peak));
  });

  it('formats durations', () => {
    expect(formatDuration(383)).toBe('6 min 23 s');
    expect(formatDuration(4320)).toBe('1 h 12 min');
  });
});

describe('solarEclipseViewpoint', () => {
  it('looks down near the shadow, from the daylit side, also when the axis misses Earth', () => {
    for (const iso of ['2027-08-02T10:06:35Z', '2029-01-14T17:12:00Z']) {
      const u = new Universe();
      u.update(MakeTime(new Date(iso)));
      const earth = u.get('earth');
      const v = solarEclipseViewpoint(u);
      const sun = earth.position.clone().negate().normalize().applyMatrix3(earth.inverseRotation);
      expect(v.length()).toBeCloseTo(1, 9);
      expect(v.dot(sun)).toBeGreaterThan(0.3);
    }
  });
});
