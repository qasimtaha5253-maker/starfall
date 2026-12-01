import { describe, expect, it } from 'vitest';
import { DRAG_THRESHOLD, PinchTracker, ROTATE_THRESHOLD, type PinchMode } from './pinchGesture';

type Frame = [number, number, number, number];

const run = (frames: Frame[]) => {
  const t = new PinchTracker();
  const [ax, ay, bx, by] = frames[0];
  t.start({ x: ax, y: ay }, { x: bx, y: by });
  const acc = { zoom: 0, rotation: 0, tilt: 0, modes: new Set<PinchMode>(), pan: { x: 0, y: 0 } };
  for (const [x1, y1, x2, y2] of frames.slice(1)) {
    const u = t.update({ x: x1, y: y1 }, { x: x2, y: y2 });
    acc.zoom += Math.log(u.scale);
    acc.rotation += u.rotation;
    acc.tilt += u.tiltPx;
    if (u.mode) acc.modes.add(u.mode);
    if (u.mode === 'pan') acc.pan = { x: u.cx, y: u.cy };
  }
  return acc;
};

describe('PinchTracker', () => {
  it('turns a plain pinch into zoom only, even with uneven finger speeds and wobble', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 20; i++) {
      const w = (i % 3) - 1;
      frames.push([150 - i * 1.5, 400 - i * 0.3 + w, 250 + i * 4, 420 + i * 0.8 - w]);
    }
    const r = run(frames);
    expect([...r.modes]).toEqual(['zoom']);
    // The whole spread counts, including the part before recognition.
    const d0 = Math.hypot(100, 20);
    const d1 = Math.hypot(250 + 80 - (150 - 30), 420 + 16 - (400 - 6));
    expect(r.zoom).toBeCloseTo(Math.log(d1 / d0), 1);
    expect(r.rotation).toBe(0);
    expect(r.tilt).toBe(0);
  });

  it('a pinch that also twists a little stays a zoom', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * 0.25; // 14° of twist while spreading a lot
      const r = 60 + i * 8;
      frames.push([
        300 - r * Math.cos(a),
        400 - r * Math.sin(a),
        300 + r * Math.cos(a),
        400 + r * Math.sin(a),
      ]);
    }
    const r = run(frames);
    expect([...r.modes]).toEqual(['zoom']);
    expect(r.rotation).toBe(0);
  });

  it('rotates only beyond the threshold, by the excess, without zooming', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 30; i++) {
      const a = (i / 30) * 0.6;
      frames.push([
        300 - 100 * Math.cos(a),
        400 - 100 * Math.sin(a),
        300 + 100 * Math.cos(a),
        400 + 100 * Math.sin(a),
      ]);
    }
    const r = run(frames);
    expect([...r.modes]).toEqual(['rotate']);
    expect(r.rotation).toBeCloseTo(0.6 - ROTATE_THRESHOLD, 2);
    expect(r.zoom).toBe(0);
  });

  it('tilts on a two-finger vertical drag, from the moment it is recognised', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 20; i++) frames.push([200 + (i % 2), 300 + i * 5, 300, 300 + i * 5]);
    const r = run(frames);
    expect([...r.modes]).toEqual(['tilt']);
    expect(r.tilt).toBeGreaterThan(100 - DRAG_THRESHOLD - 6);
    expect(r.tilt).toBeLessThan(100 - DRAG_THRESHOLD + 6);
    expect(r.zoom).toBeCloseTo(0, 2);
    expect(r.rotation).toBe(0);
  });

  it('pans on a sideways two-finger drag and never tilts', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 20; i++) frames.push([200 + i * 5, 300 + i * 2, 300 + i * 5, 300 + i * 2]);
    const r = run(frames);
    expect([...r.modes]).toEqual(['pan']);
    expect(r.tilt).toBe(0);
    expect(r.pan.x).toBeCloseTo(350, 0);
  });

  it('does nothing below every threshold', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 10; i++) frames.push([200 + (i % 2) * 2, 300 + i, 300 - (i % 2) * 2, 300 + i]);
    const r = run(frames);
    expect(r.modes.size).toBe(0);
    expect(r.zoom).toBe(0);
  });
});
