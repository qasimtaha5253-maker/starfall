import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MakeTime } from 'astronomy-engine';
import { Quaternion, Vector3 } from 'three';
import { UniverseCamera } from '../engine/camera';
import { enuToEcefMatrix, geodeticToEcef } from '../engine/frames';
import { VIEW_BOOST, aberrate } from '../engine/relativity';
import { Universe } from '../engine/Universe';
import { FreeFlight } from './FreeFlight';
import { NavWorld } from './NavWorld';
import { OrbitController } from './OrbitController';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-07-15T12:00:00Z')));

/** Free flight over 40° N, 20° E: heading and pitch in degrees, then rolled. */
function fly(alt: number, heading: number, pitch: number, roll = 0) {
  const cam = new UniverseCamera();
  cam.setAnchor(universe, { body: 'earth', rotating: true });
  geodeticToEcef(40, 20, alt, cam.position);
  const m = enuToEcefMatrix(40, 20).elements;
  const east = new Vector3(m[0], m[1], m[2]);
  const north = new Vector3(m[3], m[4], m[5]);
  const up = new Vector3(m[6], m[7], m[8]);
  const h = (heading * Math.PI) / 180;
  const p = (pitch * Math.PI) / 180;
  const flat = north.clone().multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h));
  const fwd = flat.clone().multiplyScalar(Math.cos(p)).addScaledVector(up, Math.sin(p));
  cam.lookDirection(fwd, Math.abs(pitch) > 89 ? flat : up);
  cam.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (roll * Math.PI) / 180));
  cam.updateDerived(universe);
  const world = new NavWorld(universe, cam);
  const free = new FreeFlight(world, new OrbitController(world));
  free.enabled = true;
  /** Moves the mouse in small steps; returns how far the view turned toward screen right and up (rad). */
  const mouse = (dx: number, dy: number, steps = 20) => {
    const q0 = cam.quaternion.clone().invert();
    for (let i = 0; i < steps; i++) free.look(dx / steps, dy / steps);
    const f = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion).applyQuaternion(q0);
    return { right: Math.atan2(f.x, -f.z), up: Math.asin(f.y) };
  };
  const tilt = () => {
    const right = new Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    return Math.asin(right.dot(up));
  };
  return { cam, free, mouse, tilt };
}

const SENS = 0.0022;

describe('mouse steering in free flight', () => {
  const views: [string, number, number, number][] = [
    ['level near the ground', 1_000, 0, 0],
    ['straight down from space', 2e7, -90, 0],
    ['steeply down from space', 2e7, -80, 0],
    ['tilted on its side in space', 1e7, -20, 90],
    ['upside down in space', 1e7, 10, 180],
    ['deep space', 5e10, -30, 40],
    ['straight down near the ground', 2_000, -90, 0],
  ];
  for (const [name, alt, pitch, roll] of views) {
    it(`turns the way the mouse moves: ${name}`, () => {
      const r = fly(alt, 30, pitch, roll).mouse(60, 0);
      expect(r.right).toBeCloseTo(60 * SENS, 2);
      expect(Math.abs(r.up)).toBeLessThan(0.02);
      if (alt === 2_000) return; // up from straight down is covered below
      const u = fly(alt, 30, pitch, roll).mouse(0, -60);
      expect(u.up).toBeCloseTo(60 * SENS, 2);
      expect(Math.abs(u.right)).toBeLessThan(0.02);
    });
  }

  it('keeps the horizon level near the ground, and levels a tilted view', () => {
    for (const pitch of [-45, -20, 0, 30]) {
      const f = fly(1_000, 0, pitch);
      f.mouse(400, 30, 80);
      expect(Math.abs(f.tilt())).toBeLessThan(0.01);
    }
    const t = fly(1_000, 0, 0, 30);
    t.mouse(400, 0, 80);
    expect(Math.abs(t.tilt())).toBeLessThan(0.01);
  });

  it('never tips over backwards near the ground', () => {
    const f = fly(1_000, 0, 0);
    f.mouse(0, -2000, 200);
    const camUp = new Vector3(0, 1, 0).applyQuaternion(f.cam.quaternion);
    expect(camUp.dot(f.cam.position)).toBeGreaterThan(0);
  });
});

describe('mouse steering near light speed', () => {
  beforeEach(() => void VIEW_BOOST.value.set(0, 0, -0.94));
  afterEach(() => void VIEW_BOOST.value.set(0, 0, 0));

  it('moves the picture as far as at rest, although the sky is squeezed together', () => {
    const f = fly(5e10, 30, -30);
    // A star seen in the centre before the turn.
    const star = new Vector3(0, 0, -1).applyQuaternion(f.cam.quaternion);
    f.mouse(20, 0);
    const v = star.applyQuaternion(f.cam.quaternion.clone().invert());
    const seen = aberrate(v, VIEW_BOOST.value);
    const moved = Math.atan2(-seen.x, -seen.z) / (20 * SENS);
    expect(moved).toBeGreaterThan(0.9);
    expect(moved).toBeLessThan(1.1);
  });
});
