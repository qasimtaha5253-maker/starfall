import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { EQJ_TO_ECL, raDecToEquatorial } from '../engine/frames';
import {
  exoPlanetId,
  hostAliases,
  meanAnomaly,
  orbitPathSky,
  orbitPositionSky,
  periodDays,
  planetAliases,
  planetClass,
  semiMajorAxisAU,
  skyBasisEcliptic,
  solveKepler,
  type ExoHost,
} from './exoplanets';

const TRAPPIST: ExoHost = {
  n: 'TRAPPIST-1',
  i: -1,
  ra: 346.6263919,
  dec: -5.0434618,
  d: 12.43,
  t: 2566,
  r: 0.1192,
  m: 0.0898,
  p: [
    {
      n: 'TRAPPIST-1 b',
      dm: 'Transit',
      y: 2016,
      P: 1.510826,
      a: 0.01154,
      e: 0.00622,
      inc: 89.728,
      w: 336.86,
      tc: 2457322.514193,
      R: 1.116,
      M: 1.374,
    },
  ],
};
const PROXIMA: ExoHost = {
  n: 'Proxima Cen',
  i: 5,
  ra: 217.39,
  dec: -62.68,
  d: 1.3,
  m: 0.122,
  p: [{ n: 'Proxima Cen b', dm: 'Radial Velocity', y: 2016, P: 11.18465 }],
};

describe('exoplanet orbits', () => {
  it('solves Kepler’s equation', () => {
    for (const e of [0, 0.1, 0.5, 0.9])
      for (const M of [0.1, 1, 2.5, 5]) {
        const E = solveKepler(M, e);
        expect(E - e * Math.sin(E)).toBeCloseTo(M, 10);
      }
  });

  it('fills in the orbit size from the period with Kepler’s third law', () => {
    expect(semiMajorAxisAU({ n: 'x', P: 365.25 }, { ...PROXIMA, m: 1 })).toBeCloseTo(1, 6);
    // Proxima b: 11.2 d around a 0.12 M☉ star ≈ 0.049 AU (measured: 0.0485).
    expect(semiMajorAxisAU(PROXIMA.p[0], PROXIMA)).toBeCloseTo(0.0485, 3);
    expect(periodDays({ n: 'x', a: 1 }, { ...PROXIMA, m: 1 })).toBeCloseTo(365.25, 3);
  });

  it('a transiting planet is in front of its star, seen from Earth, at its transit time', () => {
    const p = TRAPPIST.p[0];
    const starR = (0.1192 * 6.957e8) / 1.495978707e11; // AU
    for (const k of [0, 1, 1000]) {
      const at = orbitPositionSky(p, TRAPPIST, p.tc! + k * p.P!);
      expect(at.z).toBeGreaterThan(0.9 * p.a!); // towards us
      expect(Math.hypot(at.x, at.y)).toBeLessThan(starR); // across the disc
      expect(at.length()).toBeCloseTo(
        p.a! *
          (1 -
            p.e! * Math.cos(solveKepler(meanAnomaly(p, TRAPPIST, p.tc! + k * p.P!).M % (2 * Math.PI), p.e!))),
        9,
      );
    }
    // Half an orbit later it is behind the star.
    expect(orbitPositionSky(p, TRAPPIST, p.tc! + p.P! / 2).z).toBeLessThan(0);
    expect(meanAnomaly(p, TRAPPIST, 0).known).toBe(true);
    expect(meanAnomaly(PROXIMA.p[0], PROXIMA, 0).known).toBe(false);
  });

  it('the drawn orbit passes through the planet', () => {
    const p = TRAPPIST.p[0];
    const path = orbitPathSky(p, TRAPPIST, 2048);
    const at = orbitPositionSky(p, TRAPPIST, 2460000.3);
    let best = Infinity;
    for (let k = 0; k < path.length; k += 3)
      best = Math.min(best, Math.hypot(path[k] - at.x, path[k + 1] - at.y, path[k + 2] - at.z));
    expect(best).toBeLessThan(p.a! * 0.005);
  });

  it('sky axes: north and east on the sky, and back towards the Sun', () => {
    const b = skyBasisEcliptic(TRAPPIST.ra, TRAPPIST.dec);
    const dir = raDecToEquatorial(TRAPPIST.ra, TRAPPIST.dec, 1, new Vector3()).applyMatrix3(EQJ_TO_ECL);
    expect(b.toSun.dot(dir)).toBeCloseTo(-1, 9);
    expect(b.north.dot(b.east)).toBeCloseTo(0, 9);
    expect(b.north.dot(dir)).toBeCloseTo(0, 9);
    // Right-handed: north × east = towards the observer.
    expect(new Vector3().crossVectors(b.north, b.east).dot(b.toSun)).toBeCloseTo(1, 9);
    // North points to higher declination.
    const up = raDecToEquatorial(TRAPPIST.ra, TRAPPIST.dec + 0.01, 1, new Vector3()).applyMatrix3(EQJ_TO_ECL);
    expect(up.sub(dir).dot(b.north)).toBeGreaterThan(0);
  });
});

describe('exoplanet names', () => {
  it('expands catalogue host names to the names people type', () => {
    expect(hostAliases('Proxima Cen')).toEqual(['Proxima Centauri', 'Proxima']);
    expect(hostAliases('eps Eri')).toEqual(['Epsilon Eridani']);
    expect(hostAliases('51 Peg')).toEqual(['51 Pegasi']);
    expect(hostAliases('ups And')).toEqual(['Upsilon Andromedae']);
    expect(hostAliases('alf Cen A')).toEqual(['Alpha Centauri A']);
    expect(hostAliases('HD 209458')).toEqual([]);
    expect(hostAliases('TRAPPIST-1')).toEqual([]);
    expect(planetAliases(PROXIMA, PROXIMA.p[0])).toContain('Proxima b');
    expect(planetAliases(PROXIMA, PROXIMA.p[0])).toContain('Proxima Centauri b');
    expect(exoPlanetId(TRAPPIST, TRAPPIST.p[0])).toBe('exo:TRAPPIST-1/b');
  });

  it('classifies planets by size', () => {
    expect(planetClass({ n: 'x', R: 1.1 })).toBe('Rocky planet (Earth-size)');
    expect(planetClass({ n: 'x', R: 2.5 })).toBe('Sub-Neptune');
    expect(planetClass({ n: 'x', R: 14, T: 1300 })).toBe('Hot Jupiter');
    expect(planetClass({ n: 'x' })).toBe('Exoplanet');
  });
});
