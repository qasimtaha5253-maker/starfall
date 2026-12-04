import { describe, expect, it } from 'vitest';
import {
  flybyWeight,
  hermite1,
  parseHorizons,
  parseHorizonsDate,
  parseTle,
  thinSamples,
} from './build-spacecraft.mjs';

const HORIZONS_RESULT = [
  '*******************************************************************************',
  '$$SOE',
  '2443392.083616000, A.D. 1977-Sep-05 14:00:24.4224,  1.443750255389447E+08, -4.358099752193397E+07, -1.350403807334602E+03,  1.579479011459527E+01,  4.054073600043587E+01,  8.234026469982219E-01,',
  '2443393.083616000, A.D. 1977-Sep-06 14:00:24.4224,  1.453760237003540E+08, -4.027815588076422E+07,  6.214975811383128E+04,  1.126000000000000E+01,  3.700000000000000E+01,  7.000000000000000E-01,',
  '$$EOE',
  '*******************************************************************************',
].join('\n');

describe('Horizons parsing', () => {
  it('reads the vector rows between $$SOE and $$EOE', () => {
    const r = parseHorizons({ result: HORIZONS_RESULT });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0].jd).toBeCloseTo(2443392.083616, 6);
    expect(r.rows[0].p[0]).toBeCloseTo(1.443750255389447e8, 0);
    expect(r.rows[0].p[2]).toBeCloseTo(-1350.4038, 3);
    expect(r.rows[0].v[1]).toBeCloseTo(40.540736, 6);
    expect(r.before).toBeNull();
    expect(r.after).toBeNull();
  });

  it('reads the ephemeris limits from an out-of-range answer', () => {
    const before = parseHorizons({
      error: 'x',
      result: '\nNo ephemeris for target "Gaia (spacecraft)" prior to A.D. 2013-DEC-19 09:55:26.7610 TDB\n',
    });
    expect(before.rows).toHaveLength(0);
    expect(before.before).toBeCloseTo(parseHorizonsDate('2013-DEC-19 09:55:26.7610'), 9);
    const after = parseHorizons({
      result: '\nNo ephemeris for target "Gaia (spacecraft)" after A.D. 2125-MAR-28 08:54:00.0000 TDB\n',
    });
    expect(after.after).toBeCloseTo(parseHorizonsDate('2125-MAR-28 08:54:00'), 9);
  });

  it('converts Horizons calendar dates to Julian dates', () => {
    expect(parseHorizonsDate('2000-JAN-01 12:00:00.0000')).toBeCloseTo(2451545.0, 9);
    expect(parseHorizonsDate('1977-SEP-05 14:00:24.4224')).toBeCloseTo(2443392.083616, 6);
    expect(parseHorizonsDate('not a date')).toBeNull();
  });
});

describe('trajectory thinning', () => {
  // A circular orbit of radius R km and period P days, sampled hourly for 20 days.
  const R = 1.5e8;
  const P = 365.25;
  const w = (2 * Math.PI) / P; // rad/day
  const t = [];
  const p = [];
  const v = [];
  for (let i = 0; i <= 480; i++) {
    const ti = i / 24;
    t.push(ti);
    p.push(R * Math.cos(w * ti), R * Math.sin(w * ti), 0);
    v.push((-R * w * Math.sin(w * ti)) / 86_400, (R * w * Math.cos(w * ti)) / 86_400, 0);
  }

  it('interpolates exactly at the end points', () => {
    expect(hermite1(0, 1, 2, 1, 5, 3, 0)).toBe(1);
    expect(hermite1(0, 1, 2, 1, 5, 3, 1)).toBe(5);
  });

  it('keeps few samples and reproduces every dropped one within the tolerance', () => {
    const tol = 5;
    const keep = thinSamples(t, p, v, () => tol);
    expect(keep[0]).toBe(0);
    expect(keep[keep.length - 1]).toBe(t.length - 1);
    expect(keep.length).toBeLessThan(t.length / 10);
    for (let k = 0; k < keep.length - 1; k++) {
      const a = keep[k];
      const b = keep[k + 1];
      for (let j = a + 1; j < b; j++) {
        let e2 = 0;
        for (let c = 0; c < 3; c++) {
          const x = hermite1(
            t[a],
            p[3 * a + c],
            v[3 * a + c] * 86_400,
            t[b],
            p[3 * b + c],
            v[3 * b + c] * 86_400,
            t[j],
          );
          e2 += (x - p[3 * j + c]) ** 2;
        }
        expect(Math.sqrt(e2)).toBeLessThanOrEqual(tol);
      }
    }
  });
});

describe('flyby blending weight', () => {
  it('is 1 near closest approach, 0 far away and smooth in between', () => {
    expect(flybyWeight(0).w).toBe(1);
    expect(flybyWeight(-3).w).toBe(1);
    expect(flybyWeight(8).w).toBe(0);
    expect(flybyWeight(-20).w).toBe(0);
    expect(flybyWeight(5.5).w).toBeCloseTo(0.5, 12);
    expect(flybyWeight(-5.5).w).toBeCloseTo(0.5, 12);
  });

  it('has the derivative it reports', () => {
    for (const dt of [-7, -4.2, 3.5, 6.1]) {
      const h = 1e-6;
      const fd = (flybyWeight(dt + h).w - flybyWeight(dt - h).w) / (2 * h);
      expect(flybyWeight(dt).dw).toBeCloseTo(fd, 6);
    }
  });
});

describe('TLE parsing', () => {
  it('reads a three-line CelesTrak answer with CRLF endings', () => {
    const text =
      'ISS (ZARYA)             \r\n' +
      '1 25544U 98067A   26338.03763307  .00006892  00000+0  12990-3 0  9999\r\n' +
      '2 25544  51.6304 179.5108 0007349  93.6267 266.5563 15.49706978598087\r\n';
    const t = parseTle(text);
    expect(t?.name).toBe('ISS (ZARYA)');
    expect(t?.l1.startsWith('1 25544U')).toBe(true);
    expect(t?.l2.endsWith('598087')).toBe(true);
  });

  it('rejects answers without both lines', () => {
    expect(parseTle('No GP data found')).toBeNull();
    expect(parseTle('1 25544U 98067A   26338.03763307  .00006892  00000+0  12990-3 0  9999')).toBeNull();
  });
});
