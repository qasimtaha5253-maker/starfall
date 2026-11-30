import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { HelioVector, Body, MakeTime } from 'astronomy-engine';
import {
  ECL_TO_GAL,
  EQJ_TO_ECL,
  GAL_TO_ECL,
  SUN_GALACTIC_LY,
  WGS84_A,
  WGS84_B,
  ecefToEclipticMatrix,
  ecefToGeodetic,
  eclipticMetersToGalacticLy,
  enuToEcefMatrix,
  galacticLyToEclipticMeters,
  geodeticToEcef,
  geodeticUp,
  intersectRayEllipsoid,
  quaternionFromMatrix3,
  raDecDistToGalactic,
  raDecToGalacticLB,
} from './frames';
import { METERS_PER_AU } from './units';

describe('geodetic ↔ ECEF', () => {
  it('maps the equator/prime meridian and the poles', () => {
    const p = geodeticToEcef(0, 0, 0);
    expect(p.x).toBeCloseTo(WGS84_A, 6);
    expect(p.y).toBeCloseTo(0, 6);
    expect(p.z).toBeCloseTo(0, 6);
    const np = geodeticToEcef(90, 0, 0);
    expect(np.z).toBeCloseTo(WGS84_B, 6);
    expect(Math.hypot(np.x, np.y)).toBeLessThan(1e-6);
  });

  it('matches a known reference point (CN Tower)', () => {
    // CN Tower base, 43.6426 N, 79.3871 W, ~76 m ellipsoidal height
    const p = geodeticToEcef(43.6426, -79.3871, 76);
    // Reference values from PROJ (EPSG:4979 → EPSG:4978)
    expect(p.x).toBeCloseTo(851_435.168, 3);
    expect(p.y).toBeCloseTo(-4_543_945.227, 3);
    expect(p.z).toBeCloseTo(4_379_493.039, 3);
    const syd = geodeticToEcef(-33.8568, 151.2153, 12);
    expect(syd.x).toBeCloseTo(-4_646_977.371, 3);
    expect(syd.y).toBeCloseTo(2_553_081.719, 3);
    expect(syd.z).toBeCloseTo(-3_533_273.813, 3);
  });

  it('round-trips to sub-millimetre precision everywhere', () => {
    const cases: [number, number, number][] = [
      [43.6426, -79.3871, 1.7],
      [-33.8568, 151.2153, 12],
      [27.9881, 86.925, 8848],
      [89.9999, 10, 100],
      [-89.5, -170, 2000],
      [0, 180, 400_000],
      [51.4779, -0.0015, 46],
      [10, 20, 35_786_000],
    ];
    for (const [lat, lon, h] of cases) {
      const g = ecefToGeodetic(geodeticToEcef(lat, lon, h));
      expect(g.lat).toBeCloseTo(lat, 9);
      expect(((g.lon - lon + 540) % 360) - 180).toBeCloseTo(0, 9);
      expect(g.height).toBeCloseTo(h, 3);
    }
  });

  it('handles the exact poles', () => {
    const g = ecefToGeodetic(new Vector3(0, 0, WGS84_B + 10));
    expect(g.lat).toBe(90);
    expect(g.height).toBeCloseTo(10, 6);
  });

  it('builds an orthonormal ENU basis whose up equals the geodetic normal', () => {
    const m = enuToEcefMatrix(43.6426, -79.3871);
    const e = m.elements;
    const east = new Vector3(e[0], e[1], e[2]);
    const north = new Vector3(e[3], e[4], e[5]);
    const up = new Vector3(e[6], e[7], e[8]);
    expect(east.dot(north)).toBeCloseTo(0, 12);
    expect(east.clone().cross(north).distanceTo(up)).toBeLessThan(1e-12);
    const n = geodeticUp(geodeticToEcef(43.6426, -79.3871, 0));
    expect(n.distanceTo(up)).toBeLessThan(1e-9);
  });
});

describe('RA/Dec → galactic', () => {
  it('puts the Galactic Centre at l=0, b=0', () => {
    const { l, b } = raDecToGalacticLB(266.40499, -28.93617);
    expect(Math.min(l, 360 - l)).toBeLessThan(0.01);
    expect(b).toBeCloseTo(0, 2);
  });

  it('puts the North Galactic Pole at b=+90', () => {
    expect(raDecToGalacticLB(192.85948, 27.12825).b).toBeCloseTo(90, 2);
  });

  it('matches catalogue l/b for Andromeda and the LMC', () => {
    const m31 = raDecToGalacticLB(10.6847, 41.269);
    expect(m31.l).toBeCloseTo(121.17, 1);
    expect(m31.b).toBeCloseTo(-21.57, 1);
    const lmc = raDecToGalacticLB(80.8942, -69.7561);
    expect(lmc.l).toBeCloseTo(280.47, 1);
    expect(lmc.b).toBeCloseTo(-32.89, 1);
  });

  it('places galaxies relative to the Galactic Centre', () => {
    // A source at distance 0 is the Sun.
    const sun = raDecDistToGalactic(0, 0, 0);
    expect(sun.distanceTo(SUN_GALACTIC_LY)).toBe(0);
    // Sgr A* (≈26 670 ly away) should land near the origin.
    const sgr = raDecDistToGalactic(266.41684, -29.00781, 26_670);
    expect(sgr.length()).toBeLessThan(120);
  });

  it('ecliptic ↔ galactic matrices are inverse rotations', () => {
    const v = new Vector3(1, 2, 3);
    const back = v.clone().applyMatrix3(ECL_TO_GAL).applyMatrix3(GAL_TO_ECL);
    expect(back.distanceTo(v)).toBeLessThan(1e-12);
    expect(ECL_TO_GAL.determinant()).toBeCloseTo(1, 12);
  });

  it('converts heliocentric metres to galactic light-years and back', () => {
    const p = new Vector3(3e20, -1e19, 5e18);
    const back = galacticLyToEclipticMeters(eclipticMetersToGalacticLy(p));
    expect(back.distanceTo(p) / p.length()).toBeLessThan(1e-12);
  });
});

describe('ECEF → heliocentric ecliptic', () => {
  /** Sub-solar point (lat/lon) at a given instant using the frame chain. */
  function subsolar(iso: string) {
    const time = MakeTime(new Date(iso));
    const earth = HelioVector(Body.Earth, time);
    // HelioVector is J2000 equatorial (EQJ); rotate into the ecliptic frame.
    const sunFromEarthEcl = new Vector3(-earth.x, -earth.y, -earth.z)
      .multiplyScalar(METERS_PER_AU)
      .applyMatrix3(EQJ_TO_ECL);
    // ecliptic → ECEF is the transpose of ECEF → ecliptic
    const eclToEcef = ecefToEclipticMatrix(time).transpose();
    const dir = sunFromEarthEcl.applyMatrix3(eclToEcef).normalize();
    return {
      lat: (Math.asin(dir.z) * 180) / Math.PI,
      lon: (Math.atan2(dir.y, dir.x) * 180) / Math.PI,
    };
  }

  it('puts the Sun over the equator at the March 2024 equinox', () => {
    const s = subsolar('2024-03-20T03:06:00Z');
    expect(Math.abs(s.lat)).toBeLessThan(0.05);
  });

  it('puts the Sun over the Tropic of Cancer at the June 2024 solstice', () => {
    const s = subsolar('2024-06-20T20:51:00Z');
    expect(s.lat).toBeCloseTo(23.44, 1);
    // Local apparent noon is at ~20:50 UTC at longitude ≈ −132.3°
    expect(s.lon).toBeGreaterThan(-133.5);
    expect(s.lon).toBeLessThan(-131.5);
  });

  it('puts the Sun near the Greenwich meridian at noon UTC', () => {
    const s = subsolar('2025-04-15T12:00:00Z');
    expect(Math.abs(s.lon)).toBeLessThan(1.0); // equation of time ≈ 0 mid-April
  });

  it('produces an orthonormal rotation', () => {
    const m = ecefToEclipticMatrix(MakeTime(new Date('2030-01-01T00:00:00Z')));
    expect(m.determinant()).toBeCloseTo(1, 12);
    const q = quaternionFromMatrix3(m);
    const v = new Vector3(0.3, -0.5, 0.8);
    const a = v.clone().applyMatrix3(m);
    const b = v.clone().applyQuaternion(q);
    expect(a.distanceTo(b)).toBeLessThan(1e-12);
  });
});

describe('intersectRayEllipsoid', () => {
  it('hits a sphere head on', () => {
    const t = intersectRayEllipsoid(new Vector3(10, 0, 0), new Vector3(-1, 0, 0), 2, 2);
    expect(t).toBeCloseTo(8, 12);
  });

  it('hits the flattened pole of an ellipsoid', () => {
    const t = intersectRayEllipsoid(new Vector3(0, 0, 10), new Vector3(0, 0, -1), 2, 1);
    expect(t).toBeCloseTo(9, 12);
  });

  it('misses and handles rays starting inside', () => {
    expect(intersectRayEllipsoid(new Vector3(10, 5, 0), new Vector3(-1, 0, 0), 2, 2)).toBe(-1);
    expect(intersectRayEllipsoid(new Vector3(0, 0, 0), new Vector3(1, 0, 0), 2, 2)).toBeCloseTo(2, 12);
    expect(intersectRayEllipsoid(new Vector3(10, 0, 0), new Vector3(1, 0, 0), 2, 2)).toBe(-1);
  });

  it('is precise at street level on the WGS84 ellipsoid', () => {
    const p = geodeticToEcef(43.6426, -79.3871, 2);
    const down = geodeticUp(p).negate();
    const t = intersectRayEllipsoid(p, down, WGS84_A, WGS84_B);
    expect(t).toBeCloseTo(2, 4);
  });
});
