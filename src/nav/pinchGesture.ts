/**
 * Two-finger gesture recogniser. Separates zoom (spread), rotation (twist)
 * and pan (both fingers moving the same way) so that a plain pinch never
 * rotates or pans: rotation and pan only engage once they pass a dead zone,
 * and from then on only the change beyond it is applied.
 */
export interface Point {
  x: number;
  y: number;
}

export interface PinchUpdate {
  /** Spread ratio since the previous update (>1 = fingers apart = zoom in). */
  scale: number;
  /** Rotation to apply since the previous update (rad), 0 until engaged. */
  rotation: number;
  /** Centre movement to apply since the previous update (px), 0 until engaged. */
  panX: number;
  panY: number;
  /** Current centre between the fingers. */
  cx: number;
  cy: number;
}

/** Rotation needed before twisting turns the view (rad, ≈ 9°). */
export const ROTATE_DEADZONE = 0.16;
/** Common finger travel needed before a two-finger pan engages (px). */
export const PAN_DEADZONE = 18;

export class PinchTracker {
  private a0: Point = { x: 0, y: 0 };
  private b0: Point = { x: 0, y: 0 };
  private prevD = 1;
  private prevA = 0;
  private prevC: Point = { x: 0, y: 0 };
  private startAngle = 0;
  private rotating = false;
  private panning = false;

  start(a: Point, b: Point): Point {
    this.a0 = { ...a };
    this.b0 = { ...b };
    this.prevD = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    this.startAngle = this.prevA = Math.atan2(b.y - a.y, b.x - a.x);
    this.prevC = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.rotating = false;
    this.panning = false;
    return { ...this.prevC };
  }

  update(a: Point, b: Point): PinchUpdate {
    const d = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const out: PinchUpdate = { scale: d / this.prevD, rotation: 0, panX: 0, panY: 0, cx: c.x, cy: c.y };

    // Rotation: total twist since the start must pass the dead zone first.
    if (!this.rotating && Math.abs(wrap(ang - this.startAngle)) > ROTATE_DEADZONE) {
      this.rotating = true;
      this.prevA = this.startAngle + Math.sign(wrap(ang - this.startAngle)) * ROTATE_DEADZONE;
    }
    if (this.rotating) out.rotation = wrap(ang - this.prevA);
    this.prevA = this.rotating ? ang : this.prevA;

    // Pan: both fingers must travel the same way (not apart, as in a pinch).
    if (!this.panning) {
      const va = { x: a.x - this.a0.x, y: a.y - this.a0.y };
      const vb = { x: b.x - this.b0.x, y: b.y - this.b0.y };
      const common = Math.hypot((va.x + vb.x) / 2, (va.y + vb.y) / 2);
      const same = va.x * vb.x + va.y * vb.y > 0;
      if (same && common > PAN_DEADZONE) {
        this.panning = true;
        this.prevC = c;
      }
    }
    if (this.panning) {
      out.panX = c.x - this.prevC.x;
      out.panY = c.y - this.prevC.y;
    }
    this.prevC = c;
    this.prevD = d;
    return out;
  }
}

function wrap(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}
