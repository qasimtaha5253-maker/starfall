import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { MakeTime } from 'astronomy-engine';
import { Universe } from '../engine/Universe';
import { UniverseCamera } from '../engine/camera';
import { METERS_PER_LY } from '../engine/units';
import { NavWorld, type DeepFocus } from './NavWorld';
import { OrbitController } from './OrbitController';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-12-01T00:00:00Z')));

/** A selected deep-sky object at `pos` (helio m) and a camera `start` metres sunward of it, looking at it. */
function setup(pos: Vector3, radius: number, minDist: number, start: number) {
  const focus: DeepFocus = { id: 'test', position: (o) => o.copy(pos), radius, minDist };
  const cam = new UniverseCamera();
  cam.setAnchor(universe, { body: 'sun', rotating: false });
  const dir = pos.clone().normalize();
  cam.setHelioPose(
    universe,
    pos.clone().addScaledVector(dir, -start),
    new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), dir),
  );
  cam.updateDerived(universe);
  const world = new NavWorld(universe, cam);
  world.width = 1280;
  world.height = 720;
  world.deepFocusProvider = () => focus;
  const orbit = new OrbitController(world);
  const distance = () => cam.helio.distanceTo(pos);
  /** Angle (rad) between the view direction and the object. */
  const offAxis = () =>
    cam.forward(new Vector3()).angleTo(cam.helioToAnchor(pos, new Vector3()).sub(cam.position));
  const zoom = (z: number, x = 640, y = 360) => {
    orbit.applyZoom(z, x, y);
    cam.updateDerived(universe);
  };
  return { distance, offAxis, zoom, dir, pos, cam };
}

// Betelgeuse-like: ~550 ly away, ~800 solar radii.
const BETEL = new Vector3(0.3, -0.9, -0.1).normalize().multiplyScalar(550 * METERS_PER_LY);
const BETEL_R = 5.6e11;

describe('zooming into searched stars and galaxies', () => {
  it('approaches a star and stops a few radii from it — it never vanishes', () => {
    const t = setup(BETEL, BETEL_R, BETEL_R * 4, BETEL_R * 40);
    let prev = t.distance();
    for (let i = 0; i < 200; i++) {
      t.zoom(0.25);
      const d = t.distance();
      expect(d).toBeLessThanOrEqual(prev * 1.000001);
      expect(d).toBeGreaterThanOrEqual(BETEL_R * 4 * 0.999);
      expect(t.offAxis()).toBeLessThan(0.05);
      prev = d;
    }
    expect(t.distance() / BETEL_R).toBeCloseTo(4, 3);
  });

  it('zooms back out straight away from the star, keeping it centred', () => {
    const t = setup(BETEL, BETEL_R, BETEL_R * 4, BETEL_R * 5);
    for (let i = 0; i < 20; i++) t.zoom(-0.25);
    expect(t.distance() / BETEL_R).toBeCloseTo(5 * Math.exp(5), 0);
    expect(t.offAxis()).toBeLessThan(1e-6);
  });

  it('turns toward the star and approaches it when zooming just beside it', () => {
    const t = setup(BETEL, BETEL_R, BETEL_R * 4, BETEL_R * 40);
    for (let i = 0; i < 200; i++) t.zoom(0.25, 640 + 150, 360 - 80);
    expect(t.distance() / BETEL_R).toBeCloseTo(4, 3);
    expect(t.offAxis()).toBeLessThan(0.05);
  });

  it('glides toward empty space in steps scaled to the star, not to the Sun light-years away', () => {
    const t = setup(BETEL, BETEL_R, BETEL_R * 4, 0.5 * METERS_PER_LY);
    for (let i = 0; i < 100; i++) {
      const before = t.cam.helio.clone();
      const d = t.distance();
      t.zoom(0.25, 20, 20);
      expect(t.cam.helio.distanceTo(before)).toBeLessThanOrEqual(0.5 * d * (1 - Math.exp(-0.25)) * 1.0001);
      expect(Number.isFinite(t.distance())).toBe(true);
    }
  });

  it('stops when a galaxy fills the view', () => {
    const pos = new Vector3(-0.5, 0.6, 0.6).normalize().multiplyScalar(2.5e6 * METERS_PER_LY);
    const r = 6.2e20;
    const fill = r / Math.tan((25 * Math.PI) / 180);
    const t = setup(pos, r, fill, r * 2.5);
    for (let i = 0; i < 50; i++) t.zoom(0.25);
    expect(t.distance() / fill).toBeCloseTo(1, 4);
    expect(t.offAxis()).toBeLessThan(1e-3);
  });
});
