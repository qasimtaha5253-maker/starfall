import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { EQJ_TO_GAL } from '../engine/frames';
import {
  KMS_TO_LY_PER_YR,
  LY_PER_PC,
  applyGaiaMotion,
  parseGaiaMotion,
  starPositionAt,
  velocityFromMotion,
  yearsSinceJ2000,
} from './starMotion';

/** Rows from HYG v4.1 (ra in hours, dist pc, pm mas/yr, rv km/s, x/y/z pc, vx/vy/vz pc/yr, equatorial). */
const HYG = [
  {
    name: 'Sirius',
    ra: 6.752481,
    dec: -16.716116,
    dist: 2.6371,
    pmra: -546.01,
    pmdec: -1223.08,
    rv: -9.4,
    x: -0.494323,
    y: 2.476731,
    z: -0.758485,
    v: [0.00000953, -0.00001207, -0.00001221],
  },
  {
    name: 'Arcturus',
    ra: 14.26103,
    dec: 19.18241,
    dist: 11.2575,
    pmra: -1093.45,
    pmdec: -1999.4,
    rv: -5.0,
    x: -8.823448,
    y: -5.932531,
    z: 3.698938,
    v: [-0.00005905, 0.0000322, -0.00010473],
  },
  {
    name: 'Rigil Kentaurus',
    ra: 14.660765,
    dec: -60.833976,
    dist: 1.3248,
    pmra: -3678.19,
    pmdec: 481.84,
    rv: -26.2,
    x: -0.495203,
    y: -0.414084,
    z: -1.156625,
    v: [-0.00000722, 0.00002476, 0.00002491],
  },
  {
    name: "Barnard's Star",
    ra: 17.963472,
    dec: 4.693388,
    dist: 1.8238,
    pmra: -797.84,
    pmdec: 9999.99,
    rv: -111.0,
    x: -0.017373,
    y: -1.816613,
    z: 0.149123,
    v: [-0.00000591, 0.0001204, 0.00007888],
  },
  {
    name: 'Polaris',
    ra: 2.52975,
    dec: 89.264109,
    dist: 132.626,
    pmra: 44.22,
    pmdec: -11.74,
    rv: -17.0,
    x: 1.3431,
    y: 1.047629,
    z: 132.614909,
    v: [-0.00001171, 0.00002692, -0.00001748],
  },
];

/** A one-star catalogue (galactic ly and ly/yr) from a HYG row. */
function catalogue(row: (typeof HYG)[number]) {
  const p = new Vector3(row.x, row.y, row.z).multiplyScalar(LY_PER_PC).applyMatrix3(EQJ_TO_GAL);
  const v = new Vector3(...row.v).multiplyScalar(LY_PER_PC).applyMatrix3(EQJ_TO_GAL);
  return {
    positions: new Float32Array([p.x, p.y, p.z]),
    velocities: new Float32Array([v.x, v.y, v.z]),
    flags: new Uint8Array([0]),
  };
}

function gaiaFile(rows: [number, number, number, number][]): ArrayBuffer {
  const buf = new ArrayBuffer(16 + rows.length * 16);
  const dv = new DataView(buf);
  'SFGM'.split('').forEach((c, i) => dv.setUint8(i, c.charCodeAt(0)));
  dv.setUint32(4, 1, true);
  dv.setUint32(8, rows.length, true);
  dv.setUint32(12, 16, true);
  rows.forEach(([i, a, b, c], k) => {
    dv.setUint32(16 + k * 16, i, true);
    dv.setFloat32(20 + k * 16, a, true);
    dv.setFloat32(24 + k * 16, b, true);
    dv.setFloat32(28 + k * 16, c, true);
  });
  return buf;
}

describe('stellar space motion', () => {
  it('proper motion + radial velocity → velocity matches the HYG catalogue’s own vx, vy, vz', () => {
    for (const r of HYG) {
      const v = velocityFromMotion(r.ra * 15, r.dec, r.dist, r.pmra, r.pmdec, r.rv);
      const ref = new Vector3(...r.v).multiplyScalar(LY_PER_PC);
      // HYG rounds its velocities to 1e-8 pc/yr.
      expect(v.distanceTo(ref), r.name).toBeLessThan(ref.length() * 2e-3 + 5e-8);
    }
  });

  it('Gaia DR3 values replace the catalogue’s, component by component', () => {
    const r = HYG[3]; // Barnard's Star: HYG caps its proper motion at 9999.99 mas/yr
    const cat = catalogue(r);
    const gaia = parseGaiaMotion(gaiaFile([[0, -801.551, 10362.394, -110.3]]));
    expect(applyGaiaMotion(cat.positions, cat.velocities, cat.flags, gaia)).toBe(1);
    const distPc = Math.hypot(cat.positions[0], cat.positions[1], cat.positions[2]) / LY_PER_PC;
    const want = velocityFromMotion(r.ra * 15, r.dec, distPc, -801.551, 10362.394, -110.3).applyMatrix3(
      EQJ_TO_GAL,
    );
    const got = new Vector3(cat.velocities[0], cat.velocities[1], cat.velocities[2]);
    expect(got.distanceTo(want)).toBeLessThan(want.length() * 1e-4);
    expect(cat.flags[0] & 4).toBe(4);

    // NaN keeps the catalogue's value: radial velocity only.
    const cat2 = catalogue(r);
    const before = new Vector3(cat2.velocities[0], cat2.velocities[1], cat2.velocities[2]);
    const radial = new Vector3(cat2.positions[0], cat2.positions[1], cat2.positions[2]).normalize();
    applyGaiaMotion(
      cat2.positions,
      cat2.velocities,
      cat2.flags,
      parseGaiaMotion(gaiaFile([[0, NaN, NaN, -80]])),
    );
    const after = new Vector3(cat2.velocities[0], cat2.velocities[1], cat2.velocities[2]);
    expect(after.dot(radial)).toBeCloseTo(-80 * KMS_TO_LY_PER_YR, 9);
    const tangential = (v: Vector3) => v.clone().addScaledVector(radial, -v.dot(radial));
    expect(tangential(after).distanceTo(tangential(before))).toBeLessThan(1e-9);
  });

  it('Barnard’s Star passes the Sun at ≈ 3.7–3.8 ly around AD 11,700', () => {
    const cat = catalogue(HYG[3]);
    let best = { d: Infinity, year: 0 };
    for (let y = 0; y <= 20_000; y += 10) {
      const d = starPositionAt(cat, 0, y).length();
      if (d < best.d) best = { d, year: 2000 + y };
    }
    expect(best.d).toBeGreaterThan(3.6);
    expect(best.d).toBeLessThan(3.9);
    expect(best.year).toBeGreaterThan(11_000);
    expect(best.year).toBeLessThan(12_500);
  });

  it('α Centauri closes to about 3 ly some 28,000 years from now', () => {
    const cat = catalogue(HYG[2]);
    let best = { d: Infinity, year: 0 };
    for (let y = 0; y <= 60_000; y += 50) {
      const d = starPositionAt(cat, 0, y).length();
      if (d < best.d) best = { d, year: 2000 + y };
    }
    expect(best.d).toBeGreaterThan(2.8);
    expect(best.d).toBeLessThan(3.4);
    expect(best.year).toBeGreaterThan(24_000);
    expect(best.year).toBeLessThan(32_000);
  });

  it('moves linearly from the J2000 position', () => {
    const cat = catalogue(HYG[0]);
    const p0 = starPositionAt(cat, 0, 0);
    const p1 = starPositionAt(cat, 0, 1e6);
    const pm = starPositionAt(cat, 0, -1e6);
    expect(p1.clone().add(pm).multiplyScalar(0.5).distanceTo(p0)).toBeLessThan(1e-6);
    expect(yearsSinceJ2000(Date.UTC(2000, 0, 1, 12))).toBe(0);
    expect(yearsSinceJ2000(Date.UTC(2100, 0, 1, 12))).toBeCloseTo(100, 2);
  });
});
