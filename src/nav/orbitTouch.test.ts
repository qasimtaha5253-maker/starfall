import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { MakeTime } from 'astronomy-engine';
import { Universe } from '../engine/Universe';
import { UniverseCamera } from '../engine/camera';
import { enuToEcefMatrix, geodeticToEcef } from '../engine/frames';
import { NavWorld } from './NavWorld';
import { MIN_ALTITUDE, OrbitController } from './OrbitController';
import { FreeFlight } from './FreeFlight';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-12-01T00:00:00Z')));
const earth = universe.get('earth');

/** Camera above Toronto, Earth-fixed, with heading and pitch in degrees. */
function setup(alt: number, heading: number, pitch: number) {
  const cam = new UniverseCamera();
  cam.setAnchor(universe, { body: 'earth', rotating: true });
  geodeticToEcef(43.64, -79.39, alt, cam.position);
  const e = enuToEcefMatrix(43.64, -79.39).elements;
  const east = new Vector3(e[0], e[1], e[2]);
  const north = new Vector3(e[3], e[4], e[5]);
  const up = new Vector3(e[6], e[7], e[8]);
  const h = (heading * Math.PI) / 180;
  const p = (pitch * Math.PI) / 180;
  const horiz = north.multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h));
  cam.lookDirection(horiz.clone().multiplyScalar(Math.cos(p)).addScaledVector(up, Math.sin(p)), up);
  cam.updateDerived(universe);
  const world = new NavWorld(universe, cam);
  world.width = 390;
  world.height = 844;
  const orbit = new OrbitController(world);
  const roll = () => {
    const u = world.upAt(earth, cam.position, new Vector3());
    return (Math.asin(cam.right(new Vector3()).dot(u)) * 180) / Math.PI;
  };
  const pitchDeg = () => {
    const u = world.upAt(earth, cam.position, new Vector3());
    return (Math.asin(cam.forward(new Vector3()).dot(u)) * 180) / Math.PI;
  };
  return { cam, world, orbit, roll, pitchDeg, alt: () => world.altitudeAbove(earth) };
}

describe('orbit touch navigation', () => {
  it('zooming out keeps the ground point under the fingers exactly where it is', () => {
    for (const alt of [300, 20_000, 500_000]) {
      const t = setup(alt, 30, -45);
      const hit = t.world.pickScreen(260, 600)!;
      expect(hit).not.toBeNull();
      for (let i = 0; i < 12; i++) {
        t.orbit.levelHorizon(); // as every frame does first
        t.orbit.applyZoom(-0.2, 260, 600);
        t.cam.updateDerived(universe);
      }
      expect(t.alt()).toBeGreaterThan(alt * 5);
      const s = t.world.projectToScreen(hit.point)!;
      expect(Math.hypot(s.x - 260, s.y - 600)).toBeLessThan(0.5);
      expect(Math.abs(t.roll())).toBeLessThan(0.05);
    }
  });

  it('keeps the horizon level: an accidental roll is removed without moving the view direction', () => {
    const t = setup(2_000, 0, -30);
    // Roll the camera 10° about its view axis.
    const fwd = t.cam.forward(new Vector3());
    t.cam.quaternion.premultiply(new Quaternion().setFromAxisAngle(fwd, 0.17));
    expect(Math.abs(t.roll())).toBeGreaterThan(5);
    t.orbit.levelHorizon();
    expect(Math.abs(t.roll())).toBeLessThan(1e-6);
    expect(t.cam.forward(new Vector3()).angleTo(fwd)).toBeLessThan(1e-9);
  });

  it('tilts within limits: never past straight down, never far above the horizon', () => {
    const t = setup(5_000, 0, -45);
    for (let i = 0; i < 40; i++) t.orbit.tilt(0, -0.1); // drag far "down"
    expect(t.pitchDeg()).toBeGreaterThan(-90.01);
    expect(t.pitchDeg()).toBeLessThan(-80);
    expect(t.cam.up(new Vector3()).dot(t.world.upAt(earth, t.cam.position, new Vector3()))).toBeGreaterThan(
      -1e-6,
    );
    for (let i = 0; i < 60; i++) t.orbit.tilt(0, 0.1); // and far "up"
    expect(t.pitchDeg()).toBeLessThan(12);
    expect(t.alt()).toBeGreaterThan(MIN_ALTITUDE);
    expect(Math.abs(t.roll())).toBeLessThan(1e-6);
  });

  it('twisting turns the heading about the ground point without rolling or tilting', () => {
    const t = setup(5_000, 0, -40);
    const p0 = t.pitchDeg();
    t.orbit.tilt(0.6, 0);
    expect(Math.abs(t.roll())).toBeLessThan(1e-3);
    expect(Math.abs(t.pitchDeg() - p0)).toBeLessThan(0.05);
  });
});

describe('free flight near Earth', () => {
  it('diving at full throttle slows down and stops above the ground, never through it', () => {
    const t = setup(2_000_000, 0, -90);
    const free = new FreeFlight(t.world, t.orbit);
    free.enabled = true;
    free.setThrottle(1);
    const keys = new Set(['KeyW', 'ShiftLeft']);
    let prev = t.alt();
    for (let i = 0; i < 600; i++) {
      free.update(1 / 20, keys); // a slow phone frame rate
      t.cam.updateDerived(universe);
      const a = t.alt();
      expect(a).toBeGreaterThanOrEqual(MIN_ALTITUDE - 1e-6);
      expect(a).toBeLessThanOrEqual(prev + 1e-6);
      prev = a;
    }
    expect(prev).toBeLessThan(10);
  });
});
