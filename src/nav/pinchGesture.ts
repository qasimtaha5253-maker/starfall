/**
 * Two-finger gesture recogniser, Google Earth style. Each gesture is locked
 * to ONE action as soon as it is recognised, so a pinch never also tilts or
 * rotates:
 *
 * - pinch (fingers apart / together)     → zoom
 * - twist                                → rotate heading
 * - both fingers dragged vertically      → tilt
 * - both fingers dragged any other way   → pan
 *
 * Until one of them passes its threshold nothing moves; the first to pass
 * wins (the largest relative progress if several pass in the same frame).
 */
export interface Point {
  x: number;
  y: number;
}

export type PinchMode = 'zoom' | 'rotate' | 'tilt' | 'pan';

export interface PinchUpdate {
  /** Recognised action, null while still undecided. */
  mode: PinchMode | null;
  /** True on the update that recognised the action. */
  recognised: boolean;
  /** Zoom: spread ratio to apply (>1 = fingers apart = zoom in); 1 otherwise. */
  scale: number;
  /** Rotate: twist to apply (rad, counter-clockwise on screen positive); 0 otherwise. */
  rotation: number;
  /** Tilt: vertical travel of the finger centre to apply (px, down positive); 0 otherwise. */
  tiltPx: number;
  /** Current centre between the fingers. */
  cx: number;
  cy: number;
}

/** Spread change (natural log, ≈ 7 %) that makes a gesture a zoom. */
export const ZOOM_THRESHOLD = 0.07;
/** Twist (rad, ≈ 10°) that makes a gesture a rotation. */
export const ROTATE_THRESHOLD = 0.17;
/** Common travel of both fingers (px) that makes a gesture a drag (tilt or pan). */
export const DRAG_THRESHOLD = 26;
/** A drag counts as vertical (tilt) when |dy| exceeds |dx| by this factor. */
export const VERTICAL_RATIO = 1.4;

export class PinchTracker {
  private a0: Point = { x: 0, y: 0 };
  private b0: Point = { x: 0, y: 0 };
  private d0 = 1;
  private ang0 = 0;
  private c0: Point = { x: 0, y: 0 };
  private prevD = 1;
  private prevA = 0;
  private prevC: Point = { x: 0, y: 0 };
  mode: PinchMode | null = null;

  start(a: Point, b: Point): Point {
    this.a0 = { ...a };
    this.b0 = { ...b };
    this.d0 = this.prevD = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    this.ang0 = this.prevA = Math.atan2(b.y - a.y, b.x - a.x);
    this.c0 = this.prevC = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    this.mode = null;
    return { ...this.c0 };
  }

  update(a: Point, b: Point): PinchUpdate {
    const d = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const out: PinchUpdate = {
      mode: this.mode,
      recognised: false,
      scale: 1,
      rotation: 0,
      tiltPx: 0,
      cx: c.x,
      cy: c.y,
    };

    if (this.mode === null) {
      const zoomP = Math.abs(Math.log(d / this.d0)) / ZOOM_THRESHOLD;
      const rotP = Math.abs(wrap(ang - this.ang0)) / ROTATE_THRESHOLD;
      // A drag needs both fingers travelling the same way (not apart, as in a pinch).
      const va = { x: a.x - this.a0.x, y: a.y - this.a0.y };
      const vb = { x: b.x - this.b0.x, y: b.y - this.b0.y };
      const la = Math.hypot(va.x, va.y);
      const lb = Math.hypot(vb.x, vb.y);
      const together = la > 4 && lb > 4 && va.x * vb.x + va.y * vb.y > 0.5 * la * lb;
      const cdx = c.x - this.c0.x;
      const cdy = c.y - this.c0.y;
      const dragP = together ? Math.hypot(cdx, cdy) / DRAG_THRESHOLD : 0;
      const best = Math.max(zoomP, rotP, dragP);
      if (best >= 1) {
        out.recognised = true;
        if (best === dragP) {
          this.mode = Math.abs(cdy) > VERTICAL_RATIO * Math.abs(cdx) ? 'tilt' : 'pan';
          this.prevC = c; // tilt / pan start from here: no jump
        } else if (best === zoomP) {
          this.mode = 'zoom';
          out.scale = d / this.d0; // the spread so far counts: zoom feels immediate
        } else {
          this.mode = 'rotate';
          // Only the twist beyond the threshold is applied.
          const excess = wrap(ang - this.ang0) - Math.sign(wrap(ang - this.ang0)) * ROTATE_THRESHOLD;
          out.rotation = excess;
        }
        out.mode = this.mode;
      }
    } else if (this.mode === 'zoom') {
      out.scale = d / this.prevD;
    } else if (this.mode === 'rotate') {
      out.rotation = wrap(ang - this.prevA);
    } else if (this.mode === 'tilt') {
      out.tiltPx = c.y - this.prevC.y;
    }
    this.prevD = d;
    this.prevA = ang;
    this.prevC = c;
    return out;
  }
}

function wrap(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}
