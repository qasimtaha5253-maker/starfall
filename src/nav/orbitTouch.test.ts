import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { MakeTime } from 'astronomy-engine';
import { Universe } from '../engine/Universe';
import { UniverseCamera } from '../engine/camera';
import { enuToEcefMatrix, geodeticToEcef } from '../engine/frames';
import { NavWorld } from './NavWorld';
import { MIN_ALTITUDE, OrbitController } from './OrbitController';
import { FreeFlight } from './FreeFlight';
import { localFrame } from './GlobeCamera';

const universe = new Universe();
universe.update(MakeTime(new Date('2026-12-01T00:00:00Z')));
const earth = universe.get('earth');

/** Camera above Toronto, Earth-fixed, with heading and pitch in degrees. */
function setup(alt: number, heading: number, pitch: number, size = { w: 1280, h: 720 }) {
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
  world.width = size.w;
  world.height = size.h;
  const orbit = new OrbitController(world);
  /** Roll relative to the local horizon at the camera (deg). */
  const roll = () => {
    const u = world.upAt(earth, cam.position, new Vector3());
    return (Math.asin(cam.right(new Vector3()).dot(u)) * 180) / Math.PI;
  };
  /** Roll relative to the horizon at the globe target (exactly zero by construction). */
  const targetRoll = () => {
    const g = orbit.globeState!;
    const { up } = localFrame(earth, g.target);
    return cam.right(new Vector3()).dot(up); // camera at Earth-fixed anchor: axes = ECEF
  };
  const pitchDeg = () => {
    const u = world.upAt(earth, cam.position, new Vector3());
    return (Math.asin(cam.forward(new Vector3()).dot(u)) * 180) / Math.PI;
  };
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      orbit.update(1 / 60, new Set());
      cam.updateDerived(universe);
    }
  };
  return { cam, world, orbit, roll, targetRoll, pitchDeg, frame, alt: () => world.altitudeAbove(earth) };
}

describe('wheel / pinch zoom near Earth: distance only', () => {
  for (const [label, alt, pitch] of [
    ['street', 300, -20],
    ['city', 20_000, -45],
    ['orbit', 2_000_000, -75],
  ] as const) {
    it(`at ${label} level, zooming in and out never changes heading or tilt, and the point under the cursor stays put`, () => {
      const t = setup(alt, 30, pitch);
      const x = 900;
      const y = 520;
      t.orbit.onZoom(0.0001, x, y); // gesture start
      t.frame();
      const s0 = { ...t.orbit.globeState! };
      const hit = t.world.pickScreen(x, y)!;
      expect(hit).not.toBeNull();
      const p = hit.point.clone();
      for (const z of [0.2, 0.2, 0.2, -0.2, -0.2, -0.2, -0.2]) {
        t.orbit.applyZoom(z, x, y);
        t.cam.updateDerived(universe);
        const s = t.orbit.globeState!;
        expect(Math.abs(s.heading - s0.heading)).toBeLessThan(1e-6);
        expect(Math.abs(s.tilt - s0.tilt)).toBeLessThan(1e-6);
        const scr = t.world.projectToScreen(p)!;
        expect(Math.hypot(scr.x - x, scr.y - y)).toBeLessThan(0.5);
        expect(Math.abs(t.targetRoll())).toBeLessThan(1e-9);
      }
      expect(t.orbit.globeState!.distance / s0.distance).toBeCloseTo(Math.exp(0.2), 6);
    });
  }

  it('zooming from 300 m down to street level keeps an oblique ground point exactly under the cursor', () => {
    const t = setup(300, 30, -20);
    t.frame();
    const p = t.world.pickScreen(900, 520)!.point.clone();
    for (let i = 0; i < 14; i++) {
      t.orbit.applyZoom(0.22, 900, 520);
      t.cam.updateDerived(universe);
    }
    expect(t.alt()).toBeLessThan(20);
    const s = t.world.projectToScreen(p)!;
    expect(Math.hypot(s.x - 900, s.y - 520)).toBeLessThan(0.05);
  });

  it('the wheel never rotates the view, even zooming far out with the cursor off-centre', () => {
    const t = setup(5_000, 120, -50);
    const fwd0 = t.cam.forward(new Vector3());
    for (let i = 0; i < 20; i++) {
      t.orbit.onZoom(-0.3, 300, 200);
      t.frame(3);
    }
    expect(t.alt()).toBeGreaterThan(100_000);
    // The camera is Earth-fixed: the view direction in ECEF changes only with
    // the move across the curved globe, never by a turn of the view itself.
    const s = t.orbit.globeState!;
    expect(Math.abs(s.heading - (120 * Math.PI) / 180)).toBeLessThan(1e-2);
    expect(t.cam.forward(new Vector3()).angleTo(fwd0)).toBeLessThan(0.2);
  });
});

describe('one-finger drag: the globe turns the same way wherever the drag starts', () => {
  it('a drag starting on Earth and one starting on space beside it turn the globe the same way', () => {
    const run = (startX: number) => {
      const t = setup(15_000_000, 0, -89.9, { w: 1280, h: 720 }); // whole globe in view
      t.frame();
      const lon0 = Math.atan2(t.orbit.globeState!.target.y, t.orbit.globeState!.target.x);
      const lat0 = Math.asin(t.orbit.globeState!.target.z / t.orbit.globeState!.target.length());
      t.orbit.onDragStart('primary', startX, 360);
      for (let i = 1; i <= 10; i++) t.orbit.onDrag('primary', startX + i * 6, 360 + i * 3, 6, 3);
      t.orbit.onDragEnd();
      const g = t.orbit.globeState!;
      const lon1 = Math.atan2(g.target.y, g.target.x);
      const lat1 = Math.asin(g.target.z / g.target.length());
      expect(Math.abs(t.targetRoll())).toBeLessThan(1e-9);
      return { dLon: lon1 - lon0, dLat: lat1 - lat0, onEarth: t.world.pickScreen(startX, 360) !== null };
    };
    const onEarth = run(640);
    const inSpace = run(60);
    expect(onEarth.onEarth).toBe(true);
    expect(inSpace.onEarth).toBe(false);
    // Finger right and down: the target moves west and north in both cases.
    expect(Math.sign(onEarth.dLon)).toBe(-1);
    expect(Math.sign(inSpace.dLon)).toBe(-1);
    expect(Math.sign(onEarth.dLat)).toBe(1);
    expect(Math.sign(inSpace.dLat)).toBe(1);
    // …and by a comparable amount.
    expect(inSpace.dLon / onEarth.dLon).toBeGreaterThan(0.4);
    expect(inSpace.dLon / onEarth.dLon).toBeLessThan(2.5);
  });

  it('panning keeps altitude, heading and tilt; the grabbed point follows the finger', () => {
    const t = setup(600, 30, -40);
    t.frame();
    const s0 = { ...t.orbit.globeState! };
    const alt0 = t.alt();
    const p = t.world.pickScreen(640, 500)!.point.clone();
    t.orbit.onDragStart('primary', 640, 500);
    for (let i = 1; i <= 20; i++) {
      t.orbit.onDrag('primary', 640 + i * 8, 500 - i * 6, 8, -6);
      t.cam.updateDerived(universe);
    }
    t.orbit.onDragEnd();
    expect(Math.abs(t.alt() - alt0)).toBeLessThan(0.5);
    expect(t.orbit.globeState!.heading).toBeCloseTo(s0.heading, 9);
    expect(t.orbit.globeState!.tilt).toBeCloseTo(s0.tilt, 9);
    const scr = t.world.projectToScreen(p)!;
    expect(Math.hypot(scr.x - 800, scr.y - 380)).toBeLessThan(2);
    expect(Math.abs(t.roll())).toBeLessThan(1e-6);
  });

  it('a grab near the horizon does not rush across the ground', () => {
    const t = setup(300, 0, -3);
    t.frame();
    const p0 = t.cam.position.clone();
    t.orbit.onDragStart('primary', 640, 372);
    t.orbit.onDrag('primary', 640, 432, 0, 60);
    t.cam.updateDerived(universe);
    expect(t.cam.position.distanceTo(p0)).toBeLessThan(1_500);
  });

  it('a one-finger drag right after a pinch never zooms', () => {
    const t = setup(2_000, 0, -60);
    t.frame();
    t.orbit.onPinchStart(640, 400);
    t.orbit.onPinch({ mode: 'zoom', recognised: true, scale: 1.6, rotation: 0, tiltPx: 0, cx: 640, cy: 400 });
    t.orbit.onPinchEnd();
    t.orbit.onDragStart('primary', 640, 400);
    const d0 = t.orbit.globeState!.distance;
    t.frame(30);
    expect(t.orbit.globeState!.distance).toBeCloseTo(d0, 6);
  });

  it('a cancelled one-finger drag (second finger arrived) puts the view back exactly', () => {
    const t = setup(1_000, 20, -50);
    t.frame();
    const p0 = t.cam.position.clone();
    const s0 = { ...t.orbit.globeState!, target: t.orbit.globeState!.target.clone() };
    t.orbit.onDragStart('primary', 640, 400);
    t.orbit.onDrag('primary', 680, 370, 40, -30);
    expect(t.cam.position.distanceTo(p0)).toBeGreaterThan(1);
    t.orbit.onDragCancel();
    expect(t.cam.position.distanceTo(p0)).toBeLessThan(1e-6);
    expect(t.orbit.globeState!.target.distanceTo(s0.target)).toBeLessThan(1e-6);
  });
});

describe('two fingers: twist = heading only, vertical drag = tilt only', () => {
  const tiltUpdate = (tiltPx: number) => ({
    mode: 'tilt' as const,
    recognised: false,
    scale: 1,
    rotation: 0,
    tiltPx,
    cx: 640,
    cy: 400,
  });

  it('twist changes heading only', () => {
    const t = setup(5_000, 0, -40);
    t.frame();
    const s0 = { ...t.orbit.globeState! };
    const target0 = s0.target.clone();
    t.orbit.onPinchStart(640, 400);
    t.orbit.onPinch({
      mode: 'rotate',
      recognised: true,
      scale: 1,
      rotation: 0.5,
      tiltPx: 0,
      cx: 640,
      cy: 400,
    });
    const s = t.orbit.globeState!;
    expect(s.heading).toBeCloseTo(s0.heading - 0.5, 9);
    expect(s.tilt).toBeCloseTo(s0.tilt, 12);
    expect(s.distance).toBeCloseTo(s0.distance, 6);
    expect(s.target.distanceTo(target0)).toBeLessThan(1e-6);
    expect(Math.abs(t.targetRoll())).toBeLessThan(1e-9);
  });

  it('tilt follows the fingers smoothly, changes tilt only, and clamps at straight down / the horizon', () => {
    const t = setup(3_000, 0, -60);
    t.frame();
    const s0 = { ...t.orbit.globeState! };
    t.orbit.onPinchStart(640, 400);
    t.orbit.onPinch(tiltUpdate(-120));
    const tilts: number[] = [];
    for (let i = 0; i < 40; i++) {
      t.frame();
      const s = t.orbit.globeState!;
      tilts.push(s.tilt);
      expect(s.heading).toBeCloseTo(s0.heading, 9);
      expect(s.distance).toBeCloseTo(s0.distance, 3);
      expect(Math.abs(t.targetRoll())).toBeLessThan(1e-9);
    }
    const total = tilts[tilts.length - 1] - s0.tilt;
    expect(total).toBeGreaterThan(0.3);
    expect(tilts[0] - s0.tilt).toBeLessThan(total * 0.45);
    for (let i = 1; i < tilts.length; i++)
      expect(Math.abs(tilts[i] - tilts[i - 1])).toBeLessThan(total * 0.35);
    t.orbit.onPinch(tiltUpdate(-3_000));
    t.frame(120);
    expect(t.orbit.globeState!.tilt).toBeLessThan(Math.PI / 2);
    expect(t.pitchDeg()).toBeLessThan(1);
    t.orbit.onPinch(tiltUpdate(6_000));
    t.frame(150);
    expect(t.orbit.globeState!.tilt).toBeGreaterThanOrEqual(0);
    expect(t.pitchDeg()).toBeLessThan(-85);
    t.orbit.onPinchEnd();
  });

  it('no roll, ever, through a mixed sequence of gestures', () => {
    const t = setup(8_000, 75, -35);
    t.frame();
    const ops = [
      () => t.orbit.applyZoom(0.3, 300, 600),
      () => t.orbit.turn(0.7),
      () => t.orbit.tiltBy(0.3),
      () => {
        t.orbit.onDragStart('primary', 640, 500);
        t.orbit.onDrag('primary', 500, 430, -140, -70);
        t.orbit.onDragEnd();
      },
      () => t.orbit.applyZoom(-0.6, 1100, 200),
      () => t.orbit.tiltBy(-0.5),
    ];
    for (let k = 0; k < 3; k++)
      for (const op of ops) {
        op();
        t.cam.updateDerived(universe);
        expect(Math.abs(t.targetRoll())).toBeLessThan(1e-9);
        expect(Math.abs(t.roll())).toBeLessThan(0.05);
      }
  });
});

describe('trackpad swipe', () => {
  it('moves the ground with the fingers, without zooming, turning or drifting on', () => {
    for (const [alt, pitch] of [
      [2_000, -60],
      [200_000, -60],
      [15_000_000, -89.9],
    ]) {
      const t = setup(alt, 0, pitch);
      t.frame();
      const s0 = { ...t.orbit.globeState!, target: t.orbit.globeState!.target.clone() };
      const lon = () => Math.atan2(t.orbit.globeState!.target.y, t.orbit.globeState!.target.x);
      const lon0 = lon();
      for (let i = 0; i < 10; i++) {
        t.orbit.onPan(4, 0, 900, 400);
        t.orbit.onPan(4, 0, 900, 400);
        t.frame();
      }
      const lon1 = lon();
      expect(lon1).toBeLessThan(lon0); // ground moves right: the view goes west
      // As far as the same click-and-drag.
      const d = setup(alt, 0, pitch);
      d.frame();
      d.orbit.onDragStart('primary', 900, 400);
      for (let i = 1; i <= 10; i++) d.orbit.onDrag('primary', 900 + 8 * i, 400, 8, 0);
      const g = d.orbit.globeState!.target;
      expect((lon1 - lon0) / (Math.atan2(g.y, g.x) - lon0)).toBeCloseTo(1, 1);
      expect(t.orbit.globeState!.distance / s0.distance).toBeCloseTo(1, 3);
      expect(t.orbit.globeState!.heading).toBeCloseTo(s0.heading, 3);
      t.frame(20);
      expect(lon()).toBeCloseTo(lon1, 12);
    }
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
      free.update(1 / 20, keys);
      t.cam.updateDerived(universe);
      const a = t.alt();
      expect(a).toBeGreaterThanOrEqual(MIN_ALTITUDE - 1e-6);
      expect(a).toBeLessThanOrEqual(prev + 1e-6);
      prev = a;
    }
    expect(prev).toBeLessThan(10);
  });
});
