import { describe, expect, it } from 'vitest';
import { Body, HelioVector, MakeTime } from 'astronomy-engine';
import { Vector3 } from 'three';
import { EQJ_TO_ECL } from '../engine/frames';
import { orbitPoints, positionAt, solveHyperbolic, solveKepler, type OrbitalElements } from './kepler';

// JPL SBDB full-precision elements (epoch 2461200.5 TDB) for 1 Ceres.
const CERES: OrbitalElements = {
  epoch: 2461200.5,
  e: 0.07969229514816586,
  a: 2.765552595034094,
  q: 2.545159361382861,
  i: 10.58802780183462,
  om: 80.24862682043221,
  w: 73.29421453021587,
  ma: 274.4193463761342,
  tp: 2461599.841466614,
};

describe('Kepler solvers', () => {
  it('invert the anomaly equations', () => {
    for (const e of [0, 0.1, 0.5, 0.9, 0.99]) {
      for (const M of [-3, -1, 0.2, 1.5, 3]) {
        const E = solveKepler(M, e);
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 10);
      }
    }
    const H = solveHyperbolic(2.5, 1.3);
    expect(1.3 * Math.sinh(H) - H).toBeCloseTo(2.5, 10);
  });
});

describe('Small-body positions', () => {
  it('puts Ceres at perihelion at tp, at q from the Sun', () => {
    const p = positionAt(CERES, CERES.tp!);
    expect(Math.hypot(...p)).toBeCloseTo(CERES.q, 6);
  });

  it('keeps Ceres between q and Q and matches astronomy-engine for an Earth orbit', () => {
    // astronomy-engine has no Ceres, so compare an Earth-like orbit against Earth itself.
    const t = MakeTime(new Date('2026-11-30T00:00:00Z'));
    const jd = t.tt + 2451545;
    const p = positionAt(CERES, jd);
    const r = Math.hypot(...p);
    expect(r).toBeGreaterThan(2.54);
    expect(r).toBeLessThan(2.99);
    // Earth from osculating elements (J2000 mean elements, good to ~0.01 AU over decades)
    const earth: OrbitalElements = {
      epoch: 2451545.0,
      e: 0.01671022,
      a: 1.00000011,
      q: 1.00000011 * (1 - 0.01671022),
      i: 0.00005,
      om: -11.26064,
      w: 102.94719 + 11.26064,
      ma: 100.46435 - 102.94719,
      tp: null,
    };
    const pe = positionAt(earth, jd);
    const h = HelioVector(Body.Earth, t);
    const ref = new Vector3(h.x, h.y, h.z).applyMatrix3(EQJ_TO_ECL);
    expect(Math.hypot(pe[0] - ref.x, pe[1] - ref.y, pe[2] - ref.z)).toBeLessThan(0.02);
  });

  it('handles hyperbolic and parabolic comets', () => {
    const hyper: OrbitalElements = {
      epoch: 0,
      e: 1.2,
      a: null,
      q: 1,
      i: 30,
      om: 10,
      w: 20,
      ma: null,
      tp: 2460000,
    };
    expect(Math.hypot(...positionAt(hyper, 2460000))).toBeCloseTo(1, 9);
    expect(Math.hypot(...positionAt(hyper, 2460400))).toBeGreaterThan(3);
    const para: OrbitalElements = { ...hyper, e: 1 };
    expect(Math.hypot(...positionAt(para, 2460000))).toBeCloseTo(1, 9);
    const r1 = Math.hypot(...positionAt(para, 2460100));
    const r2 = Math.hypot(...positionAt(para, 2459900));
    expect(r1).toBeCloseTo(r2, 9); // symmetric about perihelion
  });

  it('samples closed and open orbits', () => {
    const pts = orbitPoints(CERES, 360);
    let rmin = Infinity;
    let rmax = 0;
    for (let k = 0; k < 360; k++) {
      const r = Math.hypot(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]);
      rmin = Math.min(rmin, r);
      rmax = Math.max(rmax, r);
    }
    expect(rmin).toBeCloseTo(CERES.q, 4);
    expect(rmax).toBeCloseTo(CERES.a! * (1 + CERES.e), 4);
    const open = orbitPoints({ ...CERES, e: 1.5, a: null, q: 1 }, 100, 20);
    for (let k = 0; k < 100; k++)
      expect(Math.hypot(open[k * 3], open[k * 3 + 1], open[k * 3 + 2])).toBeLessThan(20.01);
  });
});
