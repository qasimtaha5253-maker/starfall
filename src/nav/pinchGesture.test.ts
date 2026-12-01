import { describe, expect, it } from 'vitest';
import { PAN_DEADZONE, PinchTracker } from './pinchGesture';

const run = (frames: [number, number, number, number][]) => {
  const t = new PinchTracker();
  const [ax, ay, bx, by] = frames[0];
  t.start({ x: ax, y: ay }, { x: bx, y: by });
  const acc = { zoom: 0, rotation: 0, panX: 0, panY: 0 };
  for (const [x1, y1, x2, y2] of frames.slice(1)) {
    const u = t.update({ x: x1, y: y1 }, { x: x2, y: y2 });
    acc.zoom += Math.log(u.scale);
    acc.rotation += u.rotation;
    acc.panX += u.panX;
    acc.panY += u.panY;
  }
  return acc;
};

describe('PinchTracker', () => {
  it('turns a plain pinch into zoom only, even with uneven finger speeds', () => {
    const frames: [number, number, number, number][] = [];
    for (let i = 0; i <= 20; i++) {
      // Fingers spread along their line at uneven speeds with a little wobble: no rotation or pan may leak out.
      const w = (i % 3) - 1;
      frames.push([150 - i * 1.5, 400 - i * 0.3 + w, 250 + i * 4, 420 + i * 0.8 - w]);
    }
    const r = run(frames);
    expect(r.zoom).toBeGreaterThan(0.4);
    expect(r.rotation).toBe(0);
    expect(r.panX).toBe(0);
    expect(r.panY).toBe(0);
  });

  it('rotates only beyond the dead zone, by the excess', () => {
    const frames: [number, number, number, number][] = [];
    for (let i = 0; i <= 30; i++) {
      const a = (i / 30) * 0.6; // 0.6 rad twist
      frames.push([
        300 - 100 * Math.cos(a),
        400 - 100 * Math.sin(a),
        300 + 100 * Math.cos(a),
        400 + 100 * Math.sin(a),
      ]);
    }
    const r = run(frames);
    expect(r.rotation).toBeCloseTo(0.6 - 0.16, 2);
    expect(Math.abs(r.zoom)).toBeLessThan(1e-9);
  });

  it('pans when both fingers move together', () => {
    const frames: [number, number, number, number][] = [];
    for (let i = 0; i <= 20; i++) frames.push([200, 300 + i * 4, 300, 300 + i * 4]);
    const r = run(frames);
    expect(r.panY).toBeGreaterThan(80 - PAN_DEADZONE - 5);
    expect(r.panX).toBe(0);
    expect(r.rotation).toBe(0);
  });
});
