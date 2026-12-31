import { MakeTime } from 'astronomy-engine';
import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { UniverseCamera } from '../engine/camera';
import { geodeticToEcef } from '../engine/frames';
import { Universe } from '../engine/Universe';
import { NavWorld } from './NavWorld';
import { OrbitController } from './OrbitController';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-12-01T00:00:00Z')));

/** The acceptance test of the whole app: one unbroken zoom out to the nearby galaxies, and back. */
it('zooms from Earth to beyond Andromeda and back without a jump or a stop', () => {
  const cam = new UniverseCamera();
  cam.setAnchor(universe, { body: 'earth', rotating: true });
  geodeticToEcef(43.64, -79.39, 5e5, cam.position);
  cam.lookDirection(cam.position.clone().negate(), new Vector3(0, 0, 1));
  cam.updateDerived(universe);
  const world = new NavWorld(universe, cam);
  world.width = 1280;
  world.height = 720;
  const orbit = new OrbitController(world);
  const earth = universe.get('earth');
  const none = new Set<string>();

  /** Scrolls steadily at 60 fps until `done`; returns the largest change of height in one frame. */
  const scroll = (amount: number, done: (alt: number) => boolean) => {
    let last = world.altitudeAbove(earth);
    let most = 0;
    for (let i = 0; i < 6000 && !done(last); i++) {
      if (i % 6 === 0) orbit.onZoom(amount, 640, 360);
      orbit.update(1 / 60, none);
      cam.setAnchor(universe, cam.chooseAnchor(universe));
      cam.updateDerived(universe);
      const alt = world.altitudeAbove(earth);
      most = Math.max(most, Math.abs(Math.log(alt / last)));
      last = alt;
    }
    expect(done(last)).toBe(true);
    return most;
  };

  expect(scroll(-0.18, (alt) => alt > 3e22)).toBeLessThan(0.08);
  orbit.stop();
  expect(scroll(0.18, (alt) => alt < 1e6)).toBeLessThan(0.08);
});
