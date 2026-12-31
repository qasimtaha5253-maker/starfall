import { MakeTime } from 'astronomy-engine';
import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { UniverseCamera } from '../engine/camera';
import { geodeticToEcef } from '../engine/frames';
import { Universe } from '../engine/Universe';
import { FlyTo } from './FlyTo';
import { NavWorld } from './NavWorld';
import type { Target } from './targets';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-07-15T12:00:00Z')));

function setup() {
  const cam = new UniverseCamera();
  cam.setAnchor(universe, { body: 'earth', rotating: true });
  geodeticToEcef(40, 20, 2e7, cam.position);
  cam.lookDirection(cam.position.clone().negate(), new Vector3(0, 0, 1));
  cam.updateDerived(universe);
  const flight = new FlyTo(new NavWorld(universe, cam), cam);
  const mars = universe.get('mars');
  const target = {
    id: 'body:mars',
    name: 'Mars',
    kind: 'body',
    anchorBody: 'mars',
    viewDistance: 1.5e7,
    position: (out: Vector3) => out.copy(mars.position),
  } as unknown as Target;
  const helio = () => {
    cam.updateDerived(universe);
    return cam.helio.clone();
  };
  return { flight, target, helio, mars };
}

it('fades instead of travelling with reduced motion', () => {
  const { flight, target, helio, mars } = setup();
  flight.reducedMotion = true;
  const from = helio();
  let arrived = false;
  flight.start(target, { onArrive: () => (arrived = true) });
  expect(flight.veil).toBe(0);
  let darkest = 0;
  let time = 0;
  while (flight.active && time < 5) {
    flight.update(1 / 60);
    time += 1 / 60;
    darkest = Math.max(darkest, flight.veil);
    // Only ever at the start or at the destination, and never seen to jump.
    const atStart = helio().distanceTo(from) < 1e3;
    const atEnd = Math.abs(helio().distanceTo(mars.position) - 1.5e7) < 1e3;
    expect(atStart || atEnd).toBe(true);
    if (atEnd && flight.active && flight.progress < 0.52) expect(flight.veil).toBeGreaterThan(0.95);
  }
  expect(arrived).toBe(true);
  expect(time).toBeLessThan(1.2);
  expect(darkest).toBeGreaterThan(0.99);
  expect(flight.veil).toBe(0);
});

it('travels, without a fade, otherwise', () => {
  const { flight, target } = setup();
  flight.start(target);
  for (let i = 0; i < 60; i++) flight.update(1 / 60);
  expect(flight.active).toBe(true);
  expect(flight.veil).toBe(0);
});
