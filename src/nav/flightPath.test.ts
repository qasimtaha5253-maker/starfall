import { describe, expect, it } from 'vitest';
import { flightDuration, smootherstep, vanWijkPath } from './flightPath';

describe('van Wijk & Nuij path', () => {
  it('hits both endpoints', () => {
    const p = vanWijkPath(1000, 10, 5);
    expect(p.u(0)).toBeCloseTo(0, 9);
    expect(p.w(0)).toBeCloseTo(10, 9);
    expect(p.u(p.S)).toBeCloseTo(1000, 6);
    expect(p.w(p.S)).toBeCloseTo(5, 6);
    expect(p.remaining(p.S)).toBeCloseTo(0, 9);
  });

  it('rises out in the middle of a long pan', () => {
    const p = vanWijkPath(1e6, 10, 10);
    const wMid = p.w(p.S / 2);
    expect(wMid).toBeGreaterThan(1e4);
    // monotonic pan
    let prev = -1;
    for (let i = 0; i <= 50; i++) {
      const u = p.u((p.S * i) / 50);
      expect(u).toBeGreaterThanOrEqual(prev - 1e-6);
      prev = u;
    }
  });

  it('remaining() agrees with u1 − u(s) and stays precise at astronomical scales', () => {
    const p = vanWijkPath(1e4, 3, 7);
    for (const f of [0, 0.25, 0.5, 0.9]) {
      const s = p.S * f;
      expect(p.remaining(s)).toBeCloseTo(p.u1 - p.u(s), 6);
    }
    // Street (2 m) to Andromeda (2.4e22 m) and back to a 500 m view:
    const big = vanWijkPath(2.4e22, 2, 500);
    expect(Number.isFinite(big.S)).toBe(true);
    const nearEnd = big.S * (1 - 1e-9);
    const rem = big.remaining(nearEnd);
    expect(rem).toBeGreaterThan(0);
    expect(rem).toBeLessThan(1e9); // metre-scale resolution survives near the end
    expect(big.w(big.S)).toBeCloseTo(500, 3);
  });

  it('handles pure zooms (no pan)', () => {
    const p = vanWijkPath(0, 1e7, 10);
    expect(p.w(0)).toBeCloseTo(1e7, 3);
    expect(p.w(p.S)).toBeCloseTo(10, 6);
    expect(p.S).toBeCloseTo(Math.log(1e6) / 1.42, 6);
  });

  it('durations scale with log distance and respect reduced motion', () => {
    const near = vanWijkPath(1e3, 100, 100);
    const far = vanWijkPath(2.4e22, 100, 1e20);
    expect(flightDuration(far.S)).toBeGreaterThan(flightDuration(near.S));
    expect(flightDuration(far.S)).toBeLessThanOrEqual(14);
    expect(flightDuration(far.S, true)).toBeLessThanOrEqual(2);
  });

  it('eases in and out', () => {
    expect(smootherstep(0)).toBe(0);
    expect(smootherstep(1)).toBe(1);
    expect(smootherstep(0.5)).toBeCloseTo(0.5, 12);
  });
});

describe('cosmic-scale flights', () => {
  it('stays finite and monotonic from Earth orbit to the whole observable universe', () => {
    const AU = 1.496e11;
    const w0 = 7.3e7;
    const w1 = 5e9 * 9.4607e15; // 5 Gly
    const p = vanWijkPath(AU, w0, w1);
    let prev = p.w(0);
    for (let i = 1; i <= 100; i++) {
      const s = (p.S * i) / 100;
      const w = p.w(s);
      const u = p.u(s);
      expect(Number.isFinite(w) && Number.isFinite(u)).toBe(true);
      expect(w).toBeGreaterThanOrEqual(prev * 0.999999);
      expect(u).toBeGreaterThanOrEqual(-1);
      expect(u).toBeLessThanOrEqual(AU * 1.000001);
      prev = w;
    }
    expect(p.w(p.S) / w1).toBeCloseTo(1, 6);
  });
});
