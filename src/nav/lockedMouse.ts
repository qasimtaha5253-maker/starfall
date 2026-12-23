/** Movement this soon (ms) after the mouse is captured belongs to the click, not to steering. */
const SETTLE_MS = 100;
/** A first movement longer than this (px) is taken for the jump. */
const FIRST_MAX = 30;
/** No hand moves the mouse faster than this (px per ms) … */
const MAX_SPEED = 12;
/** … and shorter steps than this (px) always count. */
const MIN_JUMP = 150;

/**
 * Tells real mouse movement from the false jumps some browsers report while the
 * mouse is captured. On capture (and when the browser moves the hidden cursor
 * back to the middle) the distance from the cursor's old place can arrive as
 * one huge movement, which would swing the view toward that place.
 */
export class LockedMouse {
  private lockedAt = -Infinity;
  private last = -Infinity;
  private first = true;

  /** The mouse was just captured. */
  start(now: number): void {
    this.lockedAt = this.last = now;
    this.first = true;
  }

  /** Whether a movement of (dx, dy) pixels at time `now` (ms) is the user's. */
  accept(dx: number, dy: number, now: number): boolean {
    if (dx === 0 && dy === 0) return false;
    const dt = Math.min(50, Math.max(8, now - this.last));
    this.last = now;
    // The first movement carries the jump, however long the mouse lay still.
    const first = this.first;
    this.first = false;
    const d = Math.hypot(dx, dy);
    if ((first && d > FIRST_MAX) || now - this.lockedAt < SETTLE_MS) return false;
    return d <= Math.max(MIN_JUMP, dt * MAX_SPEED);
  }
}
