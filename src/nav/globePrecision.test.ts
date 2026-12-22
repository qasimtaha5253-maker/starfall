import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { MakeTime } from 'astronomy-engine';
import { Universe } from '../engine/Universe';
import { UniverseCamera } from '../engine/camera';
import type { BodyId } from '../data/bodies';
import { NavWorld } from './NavWorld';
import { maxTiltFor, OrbitController } from './OrbitController';
import { fromGeo, toGeo } from './GlobeCamera';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-12-01T00:00:00Z')));
const DEG = Math.PI / 180;
const W = 1200;
const H = 800;

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(() => void vi.useRealTimers());

/** Camera `altKm` above a body, looking at its centre, then turned off it by (offX, offY) degrees. */
function setup(latDeg: number, altKm: number, offX = 0, offY = 0, id: BodyId = 'earth') {
  const body = universe.get(id);
  const cam = new UniverseCamera();
  cam.setAnchor(universe, { body: id, rotating: true });
  fromGeo(body, { lat: latDeg * DEG, lon: -1.4, h: altKm * 1e3 }, cam.position);
  cam.lookDirection(cam.position.clone().negate().normalize(), new Vector3(0, 0, 1));
  cam.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), offX * DEG));
  cam.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), offY * DEG));
  cam.updateDerived(universe);
  const world = new NavWorld(universe, cam);
  world.width = W;
  world.height = H;
  const orbit = new OrbitController(world);
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      vi.advanceTimersByTime(1000 / 60);
      orbit.update(1 / 60, new Set());
      cam.updateDerived(universe);
    }
  };
  /** How far the body's centre is from the middle of the screen (px). */
  const offCentre = () => {
    const c = world.projectToScreen(cam.bodyInAnchor(universe, body, new Vector3()))!;
    return Math.hypot(c.x - W / 2, c.y - H / 2);
  };
  const geo = () => toGeo(body, orbit.globeState!.target);
  /** Drags from (x, y) by n steps of (dx, dy), one per frame; returns the turn of each step (deg). */
  const drag = (x: number, y: number, dx: number, dy: number, n: number) => {
    const steps: number[] = [];
    orbit.onDragStart('primary', x, y);
    for (let i = 1; i <= n; i++) {
      const p = cam.position.clone();
      orbit.onDrag('primary', x + dx * i, y + dy * i, dx, dy);
      frame();
      steps.push(cam.position.angleTo(p) / DEG);
    }
    return steps;
  };
  return { body, cam, world, orbit, frame, offCentre, geo, drag };
}

describe('turning the whole globe', () => {
  it('turns by the same angle per pixel at the middle, at the edge and across it', () => {
    const rates: number[] = [];
    for (const [x, dx] of [
      [600, 6],
      [740, 6], // off the edge
      [860, -6], // onto the globe
      [100, 6], // on space
    ]) {
      const t = setup(0, 20_000);
      t.frame();
      rates.push(...t.drag(x, 400, dx, 0, 40));
    }
    expect(Math.max(...rates) / Math.min(...rates)).toBeLessThan(1.02);
  });

  it('a sideways drag does not slide toward a pole, and does not spin the globe near one', () => {
    for (const lat of [0, 40, 80]) {
      const t = setup(lat, 20_000);
      t.frame();
      const lat0 = t.geo().lat;
      const steps = t.drag(600, 400, 6, 0, 40);
      expect(Math.abs(t.geo().lat - lat0)).toBeLessThan(1e-9);
      expect(Math.max(...steps)).toBeLessThan(1.4);
    }
  });

  it('a small far-away globe does not spin round and round', () => {
    const t = setup(20, 240_000);
    t.frame();
    const total = t.drag(100, 400, 6, 0, 50).reduce((a, b) => a + b, 0);
    expect(total).toBeLessThan(100);
  });

  it('never lurches at middle altitudes, wherever the drag starts', () => {
    for (const alt of [2_000, 4_000, 7_000, 10_000])
      for (const x of [600, 800, 1000, 1150]) {
        const t = setup(35, alt);
        t.frame();
        const steps = t.drag(x, 380, -5, 2, 60);
        for (let i = 1; i < steps.length; i++)
          expect(steps[i] / steps[i - 1], `alt ${alt} x ${x} step ${i}`).toBeLessThan(1.6);
      }
  });

  it('a capped drag leaves nothing to catch up on: standing still stays still', () => {
    const t = setup(35, 1_500);
    t.frame();
    t.orbit.onDragStart('primary', 1150, 120);
    t.orbit.onDrag('primary', 1000, 300, -150, 180);
    const p = t.cam.position.clone();
    t.orbit.onDrag('primary', 1001, 300, 1, 0);
    expect(t.cam.position.angleTo(p) / DEG).toBeLessThan(0.5);
  });
});

describe('near the ground the grabbed point stays under the pointer', () => {
  for (const alt of [5, 100, 1_000])
    it(`at ${alt} km`, () => {
      const t = setup(45, alt);
      t.frame();
      const p = t.world.pickScreen(500, 300)!.point.clone();
      t.drag(500, 300, 5, 4, 50);
      const s = t.world.projectToScreen(p)!;
      expect(Math.hypot(s.x - 750, s.y - 500)).toBeLessThan(1);
    });
});

describe('letting go', () => {
  const after = (dx: number, n: number, pause = 0) => {
    const t = setup(0, 20_000);
    t.frame();
    t.drag(600, 400, dx, 0, n);
    t.frame(pause);
    const lon = t.geo().lon;
    t.orbit.onDragEnd();
    t.frame(120);
    return Math.abs(t.geo().lon - lon) / DEG;
  };
  it('a slow drag stops exactly where it is let go; a flick glides on, but not far', () => {
    expect(after(2, 30)).toBeLessThan(1e-6);
    expect(after(20, 10, 6)).toBeLessThan(1e-6); // fast, then held still
    expect(after(15, 10)).toBeGreaterThan(5);
    expect(after(200, 5)).toBeLessThan(90);
  });
});

describe('an off-centre globe', () => {
  it('is never swung round by the globe camera taking over', () => {
    for (const [alt, x, y] of [
      [20_000, 0.1, 0],
      [20_000, 10, 0],
      [20_000, 18, 0],
      [60_000, 12, 8],
      [200_000, 15, 0],
    ]) {
      const t = setup(20, alt, x, y);
      const q = t.cam.quaternion.clone();
      t.frame(30);
      expect(t.cam.quaternion.angleTo(q) / DEG).toBeLessThan(0.6);
    }
  });

  for (const [id, alt] of [
    ['earth', 20_000],
    ['earth', 200_000],
    ['moon', 6_000],
    ['mars', 12_000],
    ['saturn', 250_000],
  ] as const)
    it(`glides smoothly to the middle when dragged or zoomed (${id}, ${alt} km)`, () => {
      for (const act of ['drag', 'in', 'out'] as const) {
        const t = setup(20, alt, 12, -7, id);
        t.frame();
        expect(t.offCentre()).toBeGreaterThan(100);
        let turn = 0;
        const step = () => {
          const q = t.cam.quaternion.clone();
          t.frame();
          turn = Math.max(turn, t.cam.quaternion.angleTo(q) / DEG);
        };
        if (act === 'drag') t.orbit.onDragStart('primary', 600, 400);
        else t.orbit.onZoom(act === 'in' ? 0.1 : -0.1, 620, 410);
        for (let i = 0; i < 90; i++) step();
        expect(t.offCentre(), act).toBeLessThan(3);
        expect(t.orbit.globeState).not.toBeNull();
        expect(turn, act).toBeLessThan(3);
      }
    });

  it('is centred by zooming out from a tilted street-level view, without a jump', () => {
    const t = setup(40, 3);
    t.frame();
    t.orbit.tiltBy(1.2);
    let turn = 0;
    while (t.world.altitudeAbove(t.body) < 2e7) {
      t.orbit.onZoom(-0.25, 700, 300);
      for (let i = 0; i < 6; i++) {
        const q = t.cam.quaternion.clone();
        t.frame();
        turn = Math.max(turn, t.cam.quaternion.angleTo(q) / DEG);
      }
    }
    t.frame(60);
    expect(t.orbit.globeState!.tilt).toBeLessThan(0.001);
    expect(t.offCentre()).toBeLessThan(3);
    expect(turn).toBeLessThan(4);
  });

  it('is left alone while zooming toward another body', () => {
    const t = setup(20, 200_000, 12, 0);
    const moon = t.cam.bodyInAnchor(universe, universe.get('moon'), new Vector3());
    t.cam.lookDirection(moon.sub(t.cam.position).normalize(), new Vector3(0, 0, 1));
    t.cam.updateDerived(universe);
    const q = t.cam.quaternion.clone();
    t.orbit.onZoom(0.1, W / 2, H / 2);
    t.frame(30);
    expect(t.cam.quaternion.angleTo(q) / DEG).toBeLessThan(1);
  });
});

describe('tilt limit', () => {
  it('stays oblique near the ground and reaches straight down once the whole globe is in view', () => {
    expect(maxTiltFor(1_000) / DEG).toBeCloseTo(88, 5);
    expect(maxTiltFor(500_000) / DEG).toBeGreaterThan(38);
    expect(maxTiltFor(11_000_000)).toBe(0);
    let last = Infinity;
    for (let a = 1e3; a < 2e7; a *= 1.1) {
      expect(maxTiltFor(a)).toBeLessThanOrEqual(last);
      last = maxTiltFor(a);
    }
  });
});
