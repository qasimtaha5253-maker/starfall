import { describe, expect, it } from 'vitest';
import { DRAG_THRESHOLD, PinchTracker, ROTATE_THRESHOLD, type PinchMode } from './pinchGesture';

type Frame = [number, number, number, number];

const run = (frames: Frame[]) => {
  const t = new PinchTracker();
  const [ax, ay, bx, by] = frames[0];
  t.start({ x: ax, y: ay }, { x: bx, y: by });
  const acc = { zoom: 0, rotation: 0, tilt: 0, modes: new Set<PinchMode>() };
  for (const [x1, y1, x2, y2] of frames.slice(1)) {
    const u = t.update({ x: x1, y: y1 }, { x: x2, y: y2 });
    acc.zoom += Math.log(u.scale);
    acc.rotation += u.rotation;
    acc.tilt += u.tiltPx;
    if (u.mode) acc.modes.add(u.mode);
  }
  return acc;
};

/** Two fingers 100 px apart moving together by (dx, dy) in n steps, the right one drifting by `spread`. */
const drag = (dx: number, dy: number, spread = 0, n = 20): Frame[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    return [150 + dx * t, 400 + dy * t, 250 + dx * t + spread * t, 400 + dy * t + spread * 0.2 * t];
  });

describe('PinchTracker: two fingers zoom, rotate or tilt — one action each, never pan', () => {
  it('a plain pinch is zoom only, even with uneven finger speeds and wobble', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 20; i++) {
      const w = (i % 3) - 1;
      frames.push([150 - i * 1.5, 400 - i * 0.3 + w, 250 + i * 4, 420 + i * 0.8 - w]);
    }
    const r = run(frames);
    expect([...r.modes]).toEqual(['zoom']);
    const d0 = Math.hypot(100, 20);
    const d1 = Math.hypot(250 + 80 - (150 - 30), 420 + 16 - (400 - 6));
    expect(r.zoom).toBeCloseTo(Math.log(d1 / d0), 1);
    expect(r.rotation).toBe(0);
    expect(r.tilt).toBe(0);
  });

  it('a pinch with a little twist stays a zoom', () => {
    const frames: Frame[] = [];
    for (let i = 0; i <= 20; i++) {
      const a = (i / 20) * 0.25;
      const r = 60 + i * 8;
      frames.push([
        300 - r * Math.cos(a),
        400 - r * Math.sin(a),
        300 + r * Math.cos(a),
        400 + r * Math.sin(a),
      ]);
    }
    expect([...run(frames).modes]).toEqual(['zoom']);
  });

  it('a twist rotates by the excess beyond the threshold, without zooming', () => {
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

  it('a vertical two-finger drag tilts, from the moment it is recognised', () => {
    const r = run(drag(0, -120));
    expect([...r.modes]).toEqual(['tilt']);
    expect(r.tilt).toBeLessThan(-(120 - DRAG_THRESHOLD - 8));
    expect(r.zoom).toBe(0);
    expect(r.rotation).toBe(0);
  });

  it('a diagonal two-finger drag (35° off vertical) is still a tilt, by its vertical travel', () => {
    const r = run(drag(84, -120));
    expect([...r.modes]).toEqual(['tilt']);
    expect(r.tilt).toBeLessThan(-80);
  });

  it('natural finger spread during a tilt drag (fingers drifting 25 % apart) does not make it a zoom', () => {
    const r = run(drag(10, -140, 25));
    expect([...r.modes]).toEqual(['tilt']);
    expect(r.zoom).toBe(0);
  });

  it('even a sideways two-finger drag tilts (never pans)', () => {
    const r = run(drag(140, 6));
    expect([...r.modes]).toEqual(['tilt']);
  });

  it('does nothing below every threshold', () => {
    const r = run(drag(4, -8, 3, 10));
    expect(r.modes.size).toBe(0);
    expect(r.zoom).toBe(0);
  });
});
