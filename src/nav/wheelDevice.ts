/** The parts of a wheel event that tell a trackpad from a mouse wheel. */
export interface WheelSample {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey: boolean;
  /** Old companion of deltaY: −3 × for finger scrolling, in steps of 120 (or so) for a wheel. */
  wheelDeltaY?: number;
}

/**
 * Browsers report a two-finger swipe and a mouse wheel as the same event. On a
 * trackpad a swipe should move the view (and a pinch zoom it), while a wheel
 * should zoom; this tells them apart from the events themselves.
 */
export class WheelDevice {
  /** The last events came from a trackpad (or another surface that scrolls freely). */
  trackpad = false;

  /** @param ratioTells whether wheelDeltaY differs between the two (everywhere but in Safari) */
  constructor(private readonly ratioTells = typeof window === 'undefined' || !('GestureEvent' in window)) {}

  /** Looks at a scroll event (not a pinch); returns whether it is a trackpad swipe. */
  see(e: WheelSample): boolean {
    if (e.deltaMode !== 0) this.trackpad = false;
    // A wheel only scrolls sideways with Shift held.
    else if (e.deltaX !== 0 && !e.shiftKey) this.trackpad = true;
    else if (this.ratioTells && e.wheelDeltaY && e.deltaY)
      this.trackpad = Math.abs(e.wheelDeltaY + 3 * e.deltaY) < 1e-6;
    return this.trackpad;
  }
}
