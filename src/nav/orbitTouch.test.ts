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

describe('one-finger pan and two-finger tilt (phone feedback, round 3)', () => {
  const tiltUpdate = (tiltPx: number, recognised = false) => ({
    mode: 'tilt' as const,
    recognised,
    scale: 1,
    rotation: 0,
    tiltPx,
    cx: 195,
    cy: 500,
  });

  it('panning keeps the altitude constant', () => {
    const t = setup(600, 30, -40);
    const alt0 = t.alt();
    t.orbit.onDragStart('primary', 195, 600);
    for (let i = 1; i <= 20; i++) {
      t.orbit.onDrag('primary', 195 + i * 8, 600 - i * 6, 8, -6);
      t.cam.updateDerived(universe);
    }
    t.orbit.onDragEnd();
    expect(Math.abs(t.alt() - alt0)).toBeLessThan(0.05);
  });

  it('a grab near the horizon does not rush across the ground', () => {
    const t = setup(300, 0, -3); // looking almost at the horizon
    const p0 = t.cam.position.clone();
    t.orbit.onDragStart('primary', 195, 440); // just below the horizon: kilometres away
    t.orbit.onDrag('primary', 195, 500, 0, 60);
    t.cam.updateDerived(universe);
    // 60 px of finger travel may move the camera a few hundred metres, not kilometres.
    expect(t.cam.position.distanceTo(p0)).toBeLessThan(1_500);
  });

  it('a one-finger drag right after a pinch never zooms', () => {
    const t = setup(2_000, 0, -60);
    t.orbit.onPinchStart(195, 500);
    t.orbit.onPinch({ mode: 'zoom', recognised: true, scale: 1.6, rotation: 0, tiltPx: 0, cx: 195, cy: 500 });
    t.orbit.onPinchEnd(); // release inertia queued
    t.orbit.onDragStart('primary', 195, 500);
    const alt0 = t.alt();
    for (let i = 0; i < 30; i++) {
      t.orbit.update(1 / 60, new Set());
      t.cam.updateDerived(universe);
    }
    expect(Math.abs(t.alt() - alt0)).toBeLessThan(0.5);
  });

  it('a cancelled one-finger drag (second finger arrived) puts the view back exactly', () => {
    const t = setup(1_000, 20, -50);
    const p0 = t.cam.position.clone();
    const q0 = t.cam.quaternion.clone();
    t.orbit.onDragStart('primary', 195, 500);
    t.orbit.onDrag('primary', 230, 470, 35, -30);
    expect(t.cam.position.distanceTo(p0)).toBeGreaterThan(1);
    t.orbit.onDragCancel();
    expect(t.cam.position.distanceTo(p0)).toBeLessThan(1e-9);
    expect(t.cam.quaternion.angleTo(q0)).toBeLessThan(1e-6);
  });

  it('a two-finger tilt follows the fingers smoothly, level, and clamps at straight down / the horizon', () => {
    const t = setup(3_000, 0, -60);
    const p0 = t.pitchDeg();
    t.orbit.onPinchStart(195, 500);
    t.orbit.onPinch(tiltUpdate(0, true));
    t.orbit.onPinch(tiltUpdate(-120)); // fingers up: toward the horizon
    const steps: number[] = [];
    for (let i = 0; i < 40; i++) {
      t.orbit.update(1 / 60, new Set());
      t.cam.updateDerived(universe);
      steps.push(t.pitchDeg());
      expect(Math.abs(t.roll())).toBeLessThan(1e-6);
    }
    const total = steps[steps.length - 1] - p0;
    expect(total).toBeGreaterThan(20);
    // Smooth: the first frame takes only part of it, and no frame jumps.
    expect(steps[0] - p0).toBeLessThan(total * 0.45);
    for (let i = 1; i < steps.length; i++)
      expect(Math.abs(steps[i] - steps[i - 1])).toBeLessThan(total * 0.35);
    // Far up: clamped near the horizon; far down: clamped at straight down.
    t.orbit.onPinch(tiltUpdate(-2_000));
    for (let i = 0; i < 90; i++) t.orbit.update(1 / 60, new Set());
    t.cam.updateDerived(universe);
    expect(t.pitchDeg()).toBeLessThan(2);
    t.orbit.onPinch(tiltUpdate(4_000));
    for (let i = 0; i < 120; i++) t.orbit.update(1 / 60, new Set());
    t.cam.updateDerived(universe);
    expect(t.pitchDeg()).toBeGreaterThan(-90.01);
    expect(t.pitchDeg()).toBeLessThan(-85);
    t.orbit.onPinchEnd();
  });
});
