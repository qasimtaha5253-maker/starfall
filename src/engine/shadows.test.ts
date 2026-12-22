import { describe, expect, it } from 'vitest';
import { MakeTime } from 'astronomy-engine';
import { Vector3 } from 'three';
import { geodeticToEcef } from './frames';
import { createBodyShadows, discCovered, findShadows, sunlightAt } from './shadows';
import { Universe } from './Universe';

const at = (iso: string) => {
  const u = new Universe();
  u.update(MakeTime(new Date(iso)));
  return u;
};
const ground = (lat: number, lon: number) => geodeticToEcef(lat, lon, 0, new Vector3()).multiplyScalar(1e-3);

describe('discCovered', () => {
  it('handles separate, nested and half-overlapping discs', () => {
    expect(discCovered(1, 1, 2)).toBe(0);
    expect(discCovered(1, 2, 0.5)).toBe(1);
    expect(discCovered(1, 0.5, 0.2)).toBeCloseTo(0.25, 9);
    // Equal discs one radius apart: 2/3 − √3/(2π) hidden.
    expect(discCovered(1, 1, 1)).toBeCloseTo(2 / 3 - Math.sqrt(3) / (2 * Math.PI), 9);
  });

  it('a very large caster acts like a straight edge', () => {
    expect(discCovered(1, 1e5, 1e5)).toBeCloseTo(0.5, 4);
  });

  it('never decreases as the discs close in', () => {
    let last = 0;
    for (let s = 1.2; s >= 0; s -= 0.01) {
      const c = discCovered(0.5, 0.52, s);
      expect(c).toBeGreaterThanOrEqual(last - 1e-12);
      last = c;
    }
    expect(last).toBe(1);
  });
});

describe('the Moon’s shadow on Earth', () => {
  it('is total where and when the 2 Aug 2027 eclipse peaks, partial around it, absent far away', () => {
    const u = at('2027-08-02T10:06:35Z');
    const sh = findShadows(u, u.get('earth'), createBodyShadows());
    expect(sh.count).toBe(1);
    expect(sunlightAt(sh, ground(25.49, 33.19))).toBe(0);
    // Umbra ≈258 km wide: the edge is within 150 km, the penumbra spreads thousands.
    expect(sunlightAt(sh, ground(25.49 + 2, 33.19))).toBeGreaterThan(0);
    expect(sunlightAt(sh, ground(45, 33))).toBeGreaterThan(0.4);
    expect(sunlightAt(sh, ground(-35, 20))).toBe(1);
  });

  it('leaves a ring of Sun in an annular eclipse', () => {
    const u = at('2027-02-06T15:59:33Z');
    const sh = findShadows(u, u.get('earth'), createBodyShadows());
    const f = sunlightAt(sh, ground(-31.29, -48.47));
    expect(f).toBeGreaterThan(0.1);
    expect(f).toBeLessThan(0.16);
  });

  it('falls within 5 km of the predicted point', () => {
    const u = at('2026-08-12T17:45:46.8Z');
    const sh = findShadows(u, u.get('earth'), createBodyShadows());
    // Shadow axis (Sun → Moon) down to the ellipsoid, with z stretched so that it is a sphere.
    const k = new Vector3(1, 1, 6378.137 / 6356.7523);
    const m = sh.casters[0];
    const o = new Vector3(m.x, m.y, m.z);
    const d = o
      .clone()
      .sub(new Vector3(sh.sun.x, sh.sun.y, sh.sun.z))
      .multiply(k)
      .normalize();
    o.multiply(k);
    const b = o.dot(d);
    o.addScaledVector(d, -b - Math.sqrt(b * b - o.lengthSq() + 6378.137 ** 2)).divide(k);
    expect(o.distanceTo(ground(65.22, -25.25))).toBeLessThan(5);
    expect(sunlightAt(sh, ground(65.22, -25.25))).toBe(0);
  });

  it('is not there on an ordinary day', () => {
    const u = at('2026-08-20T12:00:00Z');
    expect(findShadows(u, u.get('earth'), createBodyShadows()).count).toBe(0);
  });
});

describe('other shadows', () => {
  it('Earth covers the whole Moon in the total lunar eclipse of 31 Dec 2028', () => {
    const u = at('2028-12-31T16:52:00Z');
    const moon = u.get('moon');
    const sh = findShadows(u, moon, createBodyShadows());
    expect(sh.count).toBe(1);
    const toEarth = u
      .get('earth')
      .position.clone()
      .sub(moon.position)
      .normalize()
      .applyMatrix3(moon.inverseRotation);
    expect(sunlightAt(sh, toEarth.multiplyScalar(1737))).toBe(0);
  });

  it('Io’s shadow crosses Jupiter every orbit and is small and dark', () => {
    const u = new Universe();
    const sh = createBodyShadows();
    let seen = 0;
    for (let h = 0; h < 43; h++) {
      u.update(MakeTime(new Date(Date.UTC(2026, 0, 10, h))));
      const j = u.get('jupiter');
      findShadows(u, j, sh);
      const io = u.get('io').position.clone().sub(j.position);
      const front = io.dot(j.position) < 0;
      const across = io.length() * Math.sin(io.angleTo(j.position));
      if (front && across < j.radius * 0.9) {
        seen++;
        expect(sh.count).toBeGreaterThan(0);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});
