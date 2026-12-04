import { describe, expect, it } from 'vitest';
import { Matrix3, Vector3 } from 'three';
import { AstroTime } from 'astronomy-engine';
import { eciToEcf, gstime } from 'satellite.js';
import { parseTleText } from '../../api/tle';
import {
  SPACECRAFT,
  SpacecraftEphemeris,
  isSpacecraftData,
  makeOrbiter,
  orbitSummary,
  orbiterValid,
  segmentPolyline,
  segmentState,
  temePosition,
  temeToEclipticMatrix,
  type TleRecord,
  type TrajectorySegment,
} from './spacecraft';

const ISS: TleRecord = {
  id: 'iss',
  norad: 25544,
  name: 'ISS (ZARYA)',
  l1: '1 25544U 98067A   26338.03763307  .00006892  00000+0  12990-3 0  9999',
  l2: '2 25544  51.6304 179.5108 0007349  93.6267 266.5563 15.49706978598087',
};
// 2026-12-04 00:54:11 UTC, the epoch of the element set above.
const EPOCH = new Date(Date.UTC(2026, 11, 4) + 0.03763307 * 86_400_000);

/** A circular heliocentric orbit sampled every `step` days (km, km/s). */
function circularSegment(c: 'sun' | 'earth', R: number, periodDays: number, step: number, n: number) {
  const w = (2 * Math.PI) / periodDays;
  const seg: TrajectorySegment = { c, t: [], p: [], v: [] };
  for (let i = 0; i < n; i++) {
    const t = i * step;
    seg.t.push(t);
    seg.p.push(R * Math.cos(w * t), R * Math.sin(w * t), 0);
    seg.v.push((-R * w * Math.sin(w * t)) / 86_400, (R * w * Math.cos(w * t)) / 86_400, 0);
  }
  return seg;
}

describe('spacecraft catalogue', () => {
  it('has unique ids and the six craft', () => {
    const ids = SPACECRAFT.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['iss', 'hubble', 'jwst', 'voyager-1', 'voyager-2', 'gaia']));
  });

  it('recognises the data file shape', () => {
    expect(isSpacecraftData({ v: 1, updated: 'x', tle: [], craft: [] })).toBe(true);
    expect(isSpacecraftData({ v: 2, tle: [], craft: [] })).toBe(false);
    expect(isSpacecraftData(null)).toBe(false);
  });
});

describe('Hermite trajectory segments', () => {
  const seg = circularSegment('sun', 1.5e8, 365.25, 2, 30);
  const pos = new Vector3();
  const vel = new Vector3();

  it('reproduces the samples exactly', () => {
    for (const i of [0, 7, 29]) {
      expect(segmentState(seg, seg.t[i], pos, vel)).toBe(true);
      expect(pos.x).toBeCloseTo(seg.p[3 * i], 3);
      expect(pos.y).toBeCloseTo(seg.p[3 * i + 1], 3);
      expect(vel.x).toBeCloseTo(seg.v[3 * i], 9);
      expect(vel.y).toBeCloseTo(seg.v[3 * i + 1], 9);
    }
  });

  it('follows the orbit between samples and gives its velocity', () => {
    const t = 13.3;
    segmentState(seg, t, pos, vel);
    const w = (2 * Math.PI) / 365.25;
    expect(Math.abs(pos.length() - 1.5e8)).toBeLessThan(5);
    expect(pos.x).toBeCloseTo(1.5e8 * Math.cos(w * t), -1);
    // Velocity equals the time derivative of position (km/s).
    const a = new Vector3();
    const b = new Vector3();
    const h = 1e-3;
    segmentState(seg, t - h, a);
    segmentState(seg, t + h, b);
    const fd = b.sub(a).divideScalar(2 * h * 86_400);
    expect(vel.distanceTo(fd)).toBeLessThan(1e-6);
  });

  it('is undefined outside the segment', () => {
    expect(segmentState(seg, -0.1, pos)).toBe(false);
    expect(segmentState(seg, 58.1, pos)).toBe(false);
  });

  it('draws a polyline that ends on the last sample', () => {
    const { pts, times } = segmentPolyline(seg);
    expect(times[0]).toBe(0);
    expect(times[times.length - 1]).toBe(58);
    expect(pts.length).toBe(times.length * 3);
    const clipped = segmentPolyline(seg, 10, 20);
    expect(clipped.times[0]).toBeGreaterThanOrEqual(10);
    expect(clipped.times[clipped.times.length - 1]).toBe(20);
  });
});

describe('Earth orbiters (SGP4)', () => {
  const o = makeOrbiter(ISS)!;

  it('parses the element set and its epoch', () => {
    expect(o).not.toBeNull();
    expect(o.epochJd).toBeCloseTo(EPOCH.getTime() / 86_400_000 + 2440587.5, 6);
    expect(orbiterValid(o, EPOCH)).toBe(true);
    expect(orbiterValid(o, new Date(EPOCH.getTime() + 46 * 86_400_000))).toBe(false);
  });

  it('summarises the ISS orbit', () => {
    const s = orbitSummary(o);
    // SGP4 uses the Brouwer mean motion, a hair off the Kozai value in the TLE.
    expect(s.periodMin).toBeCloseTo(1440 / 15.49706978, 1);
    expect(s.inclinationDeg).toBeCloseTo(51.6304, 3);
    expect(s.perigeeKm).toBeGreaterThan(380);
    expect(s.apogeeKm).toBeLessThan(440);
    expect(s.speedKmS).toBeCloseTo(7.66, 1);
  });

  it('propagates to a low Earth orbit', () => {
    const p = new Vector3();
    const v = new Vector3();
    expect(temePosition(o, EPOCH, p, v)).toBe(true);
    expect(p.length()).toBeGreaterThan(6378 + 380);
    expect(p.length()).toBeLessThan(6378 + 440);
    expect(v.length()).toBeCloseTo(7.66, 1);
  });

  it('turns TEME into the Earth-fixed frame the same way satellite.js does', () => {
    const date = new Date(Date.UTC(2026, 5, 1, 7, 30));
    const m = temeToEclipticMatrix(new Matrix3(), date); // identity Earth rotation → Earth-fixed
    const r = { x: 4000, y: -3000, z: 4200 };
    const ours = new Vector3(r.x, r.y, r.z).applyMatrix3(m);
    const ref = eciToEcf(r, gstime(date));
    expect(ours.x).toBeCloseTo(ref.x, 6);
    expect(ours.y).toBeCloseTo(ref.y, 6);
    expect(ours.z).toBeCloseTo(ref.z, 6);
  });
});

describe('SpacecraftEphemeris', () => {
  const earth = { position: new Vector3(1.4e11, 5e10, 0), rotation: new Matrix3() };

  it('evaluates heliocentric and geocentric segments in metres', () => {
    const eph = new SpacecraftEphemeris();
    const v1 = circularSegment('sun', 2e9, 3000, 5, 40);
    const jwst = circularSegment('earth', 1.5e6, 180, 1, 100);
    eph.setData({
      v: 1,
      updated: 'test',
      tle: [],
      craft: [
        { id: 'voyager-1', segs: [v1] },
        { id: 'jwst', segs: [jwst] },
      ],
    });
    expect(eph.has('voyager-1')).toBe(true);
    expect(eph.has('iss')).toBe(false);
    const out = new Vector3();
    const time = AstroTime.FromTerrestrialTime(10);
    expect(eph.position('voyager-1', time, earth, out)).toBe(true);
    const km = new Vector3();
    segmentState(v1, 10, km);
    expect(out.distanceTo(km.multiplyScalar(1000))).toBeLessThan(1e-3);
    expect(eph.position('jwst', time, earth, out)).toBe(true);
    segmentState(jwst, 10, km);
    expect(out.distanceTo(km.multiplyScalar(1000).add(earth.position))).toBeLessThan(1e-3);
  });

  it('clamps to the covered span when asked for the nearest position', () => {
    const eph = new SpacecraftEphemeris();
    const seg = circularSegment('sun', 2e9, 3000, 5, 10);
    eph.setData({ v: 1, updated: 'test', tle: [], craft: [{ id: 'voyager-2', segs: [seg] }] });
    const out = new Vector3();
    const late = AstroTime.FromTerrestrialTime(500);
    expect(eph.position('voyager-2', late, earth, out)).toBe(false);
    expect(eph.positionOrNearest('voyager-2', late, earth, out)).toBe(false);
    expect(out.length() / 1000).toBeCloseTo(2e9, -2);
  });

  it('keeps the newer element set', () => {
    const eph = new SpacecraftEphemeris();
    const older = { ...ISS, l1: ISS.l1.replace('26338.03763307', '26330.03763307') };
    expect(eph.mergeTle([ISS])).toBe(true);
    const v = eph.version;
    expect(eph.mergeTle([older])).toBe(false);
    expect(eph.version).toBe(v);
    expect(eph.orbiter('iss')?.record.l1).toBe(ISS.l1);
  });

  it('places the ISS a few hundred km above the Earth', () => {
    const eph = new SpacecraftEphemeris();
    eph.mergeTle([ISS]);
    const out = new Vector3();
    expect(eph.position('iss', new AstroTime(EPOCH), earth, out)).toBe(true);
    const altKm = out.distanceTo(earth.position) / 1000 - 6378;
    expect(altKm).toBeGreaterThan(380);
    expect(altKm).toBeLessThan(440);
  });
});

describe('/api/tle parsing', () => {
  it('parses CelesTrak answers and rejects truncated ones', () => {
    const t = parseTleText(`${ISS.name}\n${ISS.l1}\n${ISS.l2}\n`);
    expect(t).toEqual({ name: ISS.name, l1: ISS.l1, l2: ISS.l2 });
    expect(parseTleText(`${ISS.l1}\n${ISS.l2.slice(0, 40)}`)).toBeNull();
  });
});
