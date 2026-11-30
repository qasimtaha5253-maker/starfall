import { describe, expect, it } from 'vitest';
import { Matrix3, Quaternion, Vector3 } from 'three';
import { MakeTime, Observer, ObserverVector } from 'astronomy-engine';
import { Universe } from './Universe';
import { UniverseCamera } from './camera';
import { EQJ_TO_ECL, geodeticToEcef } from './frames';
import { METERS_PER_AU } from './units';

const time = MakeTime(new Date('2026-11-30T12:00:00Z'));
const universe = new Universe();
universe.update(time);

describe('Universe', () => {
  it('places Earth ≈1 AU from the Sun and the Moon ≈384 000 km from Earth', () => {
    const earth = universe.get('earth');
    expect(earth.position.length() / METERS_PER_AU).toBeGreaterThan(0.98);
    expect(earth.position.length() / METERS_PER_AU).toBeLessThan(1.02);
    const moonDist = universe.get('moon').position.distanceTo(earth.position);
    expect(moonDist).toBeGreaterThan(356_000_000);
    expect(moonDist).toBeLessThan(407_000_000);
  });

  it('keeps every planet near the ecliptic plane', () => {
    for (const id of ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const) {
      const p = universe.get(id).position;
      expect(Math.abs(p.z) / p.length()).toBeLessThan(Math.sin((7.5 * Math.PI) / 180));
    }
  });

  it('places moons at their orbital distance', () => {
    const titan = universe.get('titan').position.distanceTo(universe.get('saturn').position);
    expect(titan / 1000).toBeCloseTo(1_221_870, -2);
    const io = universe.get('io').position.distanceTo(universe.get('jupiter').position);
    expect(io / 1000).toBeGreaterThan(415_000);
    expect(io / 1000).toBeLessThan(430_000);
  });

  it('produces orthonormal body rotations', () => {
    for (const s of universe.bodies) {
      expect(s.rotation.determinant()).toBeCloseTo(1, 9);
      const q = new Matrix3().copy(s.rotation).multiply(s.inverseRotation);
      expect(q.elements[0]).toBeCloseTo(1, 9);
      expect(q.elements[4]).toBeCloseTo(1, 9);
    }
  });

  it("matches astronomy-engine's own terrestrial observer vectors", () => {
    for (const iso of ['2000-01-01T12:00:00Z', '2026-11-30T12:00:00Z', '2040-06-01T03:00:00Z']) {
      const t = MakeTime(new Date(iso));
      const u = new Universe();
      u.update(t);
      for (const [lat, lon] of [
        [0, 0],
        [43.6426, -79.3871],
        [-33.8568, 151.2153],
      ]) {
        const ov = ObserverVector(t, new Observer(lat, lon, 0), false);
        const ref = new Vector3(ov.x, ov.y, ov.z).multiplyScalar(METERS_PER_AU).applyMatrix3(EQJ_TO_ECL);
        const mine = geodeticToEcef(lat, lon, 0).applyMatrix3(u.get('earth').rotation);
        expect(mine.distanceTo(ref)).toBeLessThan(5); // metres
      }
    }
  });

  it('has Uranus tilted on its side', () => {
    // IAU "north" pole of Uranus (retrograde rotator) is ≈82° from ecliptic north → obliquity ≈98°.
    const pole = new Vector3(0, 0, 1).applyMatrix3(universe.get('uranus').rotation);
    const angle = (Math.acos(pole.z) * 180) / Math.PI;
    expect(angle).toBeGreaterThan(80);
    expect(angle).toBeLessThan(85);
  });
});

describe('UniverseCamera anchoring', () => {
  it('derives ECEF exactly when anchored to rotating Earth', () => {
    const cam = new UniverseCamera();
    cam.anchor = { body: 'earth', rotating: true };
    geodeticToEcef(43.6426, -79.3871, 500, cam.position);
    cam.updateDerived(universe);
    expect(cam.ecef.equals(cam.position)).toBe(true);
    const rel = cam.relativeTo(universe, universe.get('earth'));
    expect(rel.length()).toBeCloseTo(cam.position.length(), 6);
  });

  it('re-anchoring preserves the absolute pose', () => {
    const cam = new UniverseCamera();
    cam.anchor = { body: 'earth', rotating: true };
    geodeticToEcef(10, 20, 1_000_000, cam.position);
    cam.quaternion.setFromAxisAngle(new Vector3(0.3, 0.4, 0.5).normalize(), 1.1);
    cam.updateDerived(universe);
    const helio = cam.helio.clone();
    const q = cam.quatEcl.clone();

    for (const anchor of [
      { body: 'earth', rotating: false },
      { body: 'sun', rotating: false },
      { body: 'moon', rotating: false },
      { body: 'earth', rotating: true },
    ] as const) {
      cam.setAnchor(universe, anchor);
      cam.updateDerived(universe);
      expect(cam.helio.distanceTo(helio)).toBeLessThan(1e-3);
      expect(Math.abs(cam.quatEcl.dot(q))).toBeCloseTo(1, 9);
    }
  });

  it('chooses anchors by distance', () => {
    const cam = new UniverseCamera();
    cam.anchor = { body: 'earth', rotating: true };
    geodeticToEcef(0, 0, 1_000_000, cam.position);
    expect(cam.chooseAnchor(universe)).toEqual({ body: 'earth', rotating: true });
    geodeticToEcef(0, 0, 20_000_000, cam.position);
    expect(cam.chooseAnchor(universe)).toEqual({ body: 'earth', rotating: false });
    cam.position.set(5e10, 0, 0);
    expect(cam.chooseAnchor(universe).body).toBe('sun');
  });

  it("detects Earth's zone while anchored to the Sun (regression: aliased temporaries)", () => {
    const cam = new UniverseCamera();
    cam.anchor = { body: 'sun', rotating: false };
    const earth = universe.get('earth');
    cam.position.copy(earth.position).add(new Vector3(1e8, 0, 0));
    expect(cam.chooseAnchor(universe)).toEqual({ body: 'earth', rotating: false });
    expect(cam.relativeTo(universe, earth).length()).toBeCloseTo(1e8, 0);
  });

  it('orients the galactic camera consistently with the ecliptic one', () => {
    const cam = new UniverseCamera();
    cam.anchor = { body: 'sun', rotating: false };
    cam.position.set(0, 0, 1e9);
    cam.quaternion.copy(new Quaternion());
    cam.updateDerived(universe);
    // Looking down −Z (ecliptic south) must map to galactic coordinates of the south ecliptic pole.
    const fwdGal = new Vector3(0, 0, -1).applyQuaternion(cam.quatGal);
    const fwdEcl = new Vector3(0, 0, -1);
    const lat = (Math.asin(fwdGal.z) * 180) / Math.PI;
    expect(fwdEcl.z).toBe(-1);
    // South ecliptic pole is at galactic b ≈ −29.8°
    expect(lat).toBeCloseTo(-29.8, 0);
  });
});
