import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { aberrate, dopplerSeen, gamma, planckGain, viewBeta } from './relativity';
import { SPEED_OF_LIGHT as C } from './units';

const dir = (deg: number) =>
  new Vector3(Math.sin((deg * Math.PI) / 180), 0, -Math.cos((deg * Math.PI) / 180));

describe('viewBeta', () => {
  it('is the real β at modest speeds (speed read as distance per ship second)', () => {
    expect(viewBeta(0)).toBe(0);
    expect(viewBeta(0.1 * C)).toBeCloseTo(0.1 / Math.sqrt(1.01), 9);
  });

  it('keeps growing with speed but never blows up', () => {
    let last = 0;
    for (let e = -3; e < 14; e += 0.25) {
      const b = viewBeta(10 ** e * C);
      expect(b).toBeGreaterThan(last);
      last = b;
    }
    expect(last).toBeLessThan(0.95);
  });
});

describe('aberration', () => {
  it('matches cos θ′ = (cos θ + β) / (1 + β cos θ)', () => {
    const boost = new Vector3(0, 0, -0.8);
    for (const th of [0, 30, 90, 140, 180]) {
      const c = Math.cos((th * Math.PI) / 180);
      const seen = aberrate(dir(th), boost);
      expect(seen.length()).toBeCloseTo(1, 9);
      expect(-seen.z).toBeCloseTo((c + 0.8) / (1 + 0.8 * c), 9);
    }
  });

  it('moves stars at right angles to 90° − asin β ahead, keeps the sideways plane', () => {
    const seen = aberrate(new Vector3(0, 1, 0), new Vector3(0, 0, -0.5));
    expect(seen.x).toBe(0);
    expect((Math.asin(-seen.z) * 180) / Math.PI).toBeCloseTo(30, 9);
  });

  it('is undone by the opposite velocity', () => {
    const b = new Vector3(0.3, -0.2, 0.6);
    const d = new Vector3(1, 2, -2).normalize();
    expect(aberrate(aberrate(d, b), b.clone().negate()).distanceTo(d)).toBeLessThan(1e-12);
  });
});

describe('Doppler shift', () => {
  it('gives the standard factors ahead, behind and across', () => {
    const boost = new Vector3(0, 0, -0.6);
    expect(dopplerSeen(dir(0), boost)).toBeCloseTo(2, 9);
    expect(dopplerSeen(dir(180), boost)).toBeCloseTo(0.5, 9);
    expect(dopplerSeen(dir(90), boost)).toBeCloseTo(1 / gamma(0.6), 9);
  });

  it('brightens and blues light ahead, dims and reddens it behind', () => {
    expect(planckGain(0.55, 6000, 1)).toBeCloseTo(1, 12);
    expect(planckGain(0.45, 6000, 2)).toBeGreaterThan(planckGain(0.62, 6000, 2));
    expect(planckGain(0.62, 6000, 2)).toBeGreaterThan(1);
    expect(planckGain(0.45, 6000, 0.5)).toBeLessThan(planckGain(0.62, 6000, 0.5));
  });
});
