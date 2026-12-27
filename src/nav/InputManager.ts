/**
 * Unified pointer / touch / wheel / keyboard input. Converts raw DOM events
 * into high-level gestures for whichever controller is active.
 */
import { LockedMouse } from './lockedMouse';
import { PinchTracker, type PinchUpdate } from './pinchGesture';
import { WheelDevice } from './wheelDevice';

export type DragButton = 'primary' | 'secondary';

export interface GestureHandler {
  /** Wheel zoom: `amount` > 0 zooms in (natural-log units). */
  onZoom?(amount: number, x: number, y: number): void;
  /** Two-finger trackpad swipe: the content moves by (dx, dy) px. Without it, swipes zoom. */
  onPan?(dx: number, dy: number, x: number, y: number): void;
  onDragStart?(button: DragButton, x: number, y: number): void;
  onDrag?(button: DragButton, x: number, y: number, dx: number, dy: number): void;
  onDragEnd?(button: DragButton): void;
  /** A one-finger drag turned out to be the start of a two-finger gesture: undo it. */
  onDragCancel?(): void;
  /** Two-finger gesture update (locked to one action once recognised). */
  onPinch?(u: PinchUpdate): void;
  onPinchStart?(cx: number, cy: number): void;
  onPinchEnd?(): void;
  onTap?(x: number, y: number): void;
  /** One finger held still for ~0.55 s (never the mouse: pausing before a drag must not cancel it). */
  onLongPress?(x: number, y: number): void;
  onDoubleTap?(x: number, y: number): void;
}

interface PointerInfo {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
  button: number;
}

const TAP_MAX_MOVE = 8;
const TAP_MAX_TIME = 300;
const DOUBLE_TAP_TIME = 280;
const LONG_PRESS_TIME = 550;
/** A touch drag waits this long (ms) or this far (px) for a possible second finger. */
export const DRAG_DELAY_MS = 100;
export const DRAG_DELAY_PX = 10;
/** A second finger this soon (ms) after the first undoes the first finger's drag. */
export const DRAG_UNDO_MS = 350;

/** A trackpad pinch zooms by this many times the finger spread. */
const TRACKPAD_PINCH_GAIN = 2;

/** What the last touch gesture was recognised as (shown in `?diag`). */
export type GestureName =
  'none' | 'undecided' | 'pan' | 'zoom' | 'rotate' | 'tilt' | 'double-tap' | 'long-press';

export class InputManager {
  handler: GestureHandler | null = null;
  /** Called on any user input (used to cancel flights). */
  onAnyInput: (() => void) | null = null;
  readonly keys = new Set<string>();
  private readonly pointers = new Map<number, PointerInfo>();
  private readonly lockedMouse = new LockedMouse();
  private readonly wheelDevice = new WheelDevice();
  /** Scale of the running Safari trackpad pinch so far. */
  private pinchScale = 1;
  private dragButton: DragButton | null = null;
  /** Active two-finger gesture (coalesced to one update per animation frame). */
  private pinch: PinchTracker | null = null;
  private pinchFrame = 0;
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTap = { time: 0, x: 0, y: 0 };
  private moved = false;
  /** Disabled while e.g. pointer-lock free-flight handles the mouse itself. */
  enabled = true;
  readonly listeners: Array<() => void> = [];
  /** Raw mouse movement callback (pointer lock / free-flight). */
  onMouseMove: ((dx: number, dy: number) => void) | null = null;
  onKeyDown: ((e: KeyboardEvent) => void) | null = null;
  /** Pointer type of the latest press ('touch', 'mouse', 'pen'). */
  lastPointerType = 'mouse';
  /** Current / last recognised gesture. */
  gesture: GestureName = 'none';
  /** A touch press that has not yet become a drag (waiting for a second finger). */
  private pendingDrag: { x0: number; y0: number; t0: number } | null = null;
  /** When the first finger of the current touch sequence went down. */
  private firstDown = 0;

  constructor(private readonly el: HTMLElement) {
    const on = <K extends keyof HTMLElementEventMap>(
      target: HTMLElement | Window,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts);
      this.listeners.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };
    on(el, 'pointerdown', this.pointerDown);
    on(el, 'pointermove', this.pointerMove);
    on(el, 'pointerup', this.pointerUp);
    on(el, 'pointercancel', this.pointerUp);
    on(el, 'wheel', this.wheel, { passive: false });
    // Safari reports a trackpad pinch as gesture events. (So does iOS for
    // fingers on the screen, which the pointer events already cover.)
    for (const type of ['gesturestart', 'gesturechange']) {
      el.addEventListener(type, this.trackpadPinch);
      this.listeners.push(() => el.removeEventListener(type, this.trackpadPinch));
    }
    on(el, 'contextmenu', (e) => e.preventDefault());
    on(window, 'keydown', this.keyDown);
    on(window, 'keyup', this.keyUp);
    on(window, 'blur', () => this.keys.clear());
    const onLock = () => {
      if (document.pointerLockElement === el) this.lockedMouse.start(performance.now());
    };
    document.addEventListener('pointerlockchange', onLock);
    this.listeners.push(() => document.removeEventListener('pointerlockchange', onLock));
  }

  dispose(): void {
    this.listeners.forEach((f) => f());
  }

  private any(): void {
    this.onAnyInput?.();
  }

  private pointerDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    this.any();
    this.lastPointerType = e.pointerType || 'mouse';
    this.el.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      button: e.button,
    });
    this.moved = false;
    this.cancelLongPress();
    if (this.pointers.size === 1 && e.button === 0 && e.pointerType !== 'mouse') {
      const x = e.clientX;
      const y = e.clientY;
      this.longPressTimer = setTimeout(() => {
        this.longPressTimer = null;
        if (this.moved || this.pointers.size !== 1) return;
        this.moved = true; // not a tap
        if (this.dragButton) this.handler?.onDragEnd?.(this.dragButton);
        this.dragButton = null;
        this.pendingDrag = null;
        this.gesture = 'long-press';
        this.handler?.onLongPress?.(x, y);
      }, LONG_PRESS_TIME);
    }
    if (this.pointers.size === 2) {
      // A second finger: whatever the first did becomes part of a two-finger gesture.
      this.pendingDrag = null;
      if (this.dragButton) {
        if (e.pointerType === 'touch' && performance.now() - this.firstDown < DRAG_UNDO_MS)
          this.handler?.onDragCancel?.();
        else this.handler?.onDragEnd?.(this.dragButton);
      }
      this.dragButton = null;
      this.gesture = 'undecided';
      const [a, b] = [...this.pointers.values()];
      this.pinch = new PinchTracker();
      const c = this.pinch.start(a, b);
      this.handler?.onPinchStart?.(c.x, c.y);
    } else if (this.pointers.size === 1) {
      this.firstDown = performance.now();
      if (e.pointerType === 'touch') {
        // Wait briefly: this may be the first finger of a pinch / tilt / twist.
        this.pendingDrag = { x0: e.clientX, y0: e.clientY, t0: this.firstDown };
        this.gesture = 'undecided';
        return;
      }
      const secondary = e.button === 2 || e.ctrlKey || e.shiftKey;
      this.dragButton = secondary ? 'secondary' : 'primary';
      this.handler?.onDragStart?.(this.dragButton, e.clientX, e.clientY);
    }
  };

  /** One pinch update per frame: both fingers' latest positions, so the centre and angle never wobble. */
  private flushPinch = (): void => {
    this.pinchFrame = 0;
    if (!this.pinch || this.pointers.size < 2) return;
    const [a, b] = [...this.pointers.values()];
    const u = this.pinch.update(a, b);
    this.gesture = u.mode ?? 'undecided';
    this.handler?.onPinch?.(u);
    this.any();
  };

  private pointerMove = (e: PointerEvent): void => {
    if (document.pointerLockElement === this.el) {
      if (this.lockedMouse.accept(e.movementX, e.movementY, e.timeStamp))
        this.onMouseMove?.(e.movementX, e.movementY);
      return;
    }
    const p = this.pointers.get(e.pointerId);
    if (!p || !this.enabled) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (Math.hypot(p.x - p.startX, p.y - p.startY) > TAP_MAX_MOVE) {
      this.moved = true;
      this.cancelLongPress();
    }
    if (this.pointers.size >= 2 && this.pinch) {
      if (!this.pinchFrame) this.pinchFrame = requestAnimationFrame(this.flushPinch);
    } else if (this.pendingDrag && this.pointers.size === 1) {
      const pd = this.pendingDrag;
      const far = Math.hypot(p.x - pd.x0, p.y - pd.y0) >= DRAG_DELAY_PX;
      if (far || performance.now() - pd.t0 >= DRAG_DELAY_MS) {
        // Still one finger: start the pan from where it touched down (catching up at once).
        this.pendingDrag = null;
        this.dragButton = 'primary';
        this.gesture = 'pan';
        this.handler?.onDragStart?.('primary', pd.x0, pd.y0);
        this.handler?.onDrag?.('primary', p.x, p.y, p.x - pd.x0, p.y - pd.y0);
        this.any();
      }
    } else if (this.dragButton && (dx !== 0 || dy !== 0)) {
      this.handler?.onDrag?.(this.dragButton, e.clientX, e.clientY, dx, dy);
      this.any();
    }
  };

  private cancelLongPress(): void {
    if (this.longPressTimer) clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
  }

  private pointerUp = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.cancelLongPress();
    this.pointers.delete(e.pointerId);
    this.pendingDrag = null;
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
    if (this.pinch && this.pointers.size < 2) {
      if (this.pinchFrame) {
        cancelAnimationFrame(this.pinchFrame);
        this.flushPinch();
      }
      this.pinch = null;
      this.handler?.onPinchEnd?.();
      // Remaining finger does not start a drag until lifted (avoids jumps).
      this.dragButton = null;
      this.moved = true;
      return;
    }
    if (this.dragButton) {
      this.handler?.onDragEnd?.(this.dragButton);
      this.dragButton = null;
    }
    const now = performance.now();
    if (!this.moved && now - p.startTime < TAP_MAX_TIME && e.type === 'pointerup' && p.button === 0) {
      if (
        now - this.lastTap.time < DOUBLE_TAP_TIME &&
        Math.hypot(e.clientX - this.lastTap.x, e.clientY - this.lastTap.y) < 30
      ) {
        this.gesture = 'double-tap';
        this.handler?.onDoubleTap?.(e.clientX, e.clientY);
        this.lastTap.time = 0;
      } else {
        this.handler?.onTap?.(e.clientX, e.clientY);
        this.lastTap = { time: now, x: e.clientX, y: e.clientY };
      }
    }
  };

  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.enabled) return;
    this.any();
    // A trackpad pinch arrives as a wheel event with a Control key nobody holds.
    const control = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    const pinch = e.ctrlKey && !control;
    if (!e.ctrlKey && !e.metaKey && this.wheelDevice.see(e) && this.handler?.onPan) {
      this.handler.onPan(-e.deltaX, -e.deltaY, e.clientX, e.clientY);
      return;
    }
    // Normalise: pixel deltas (trackpads ≈ 1–10, mouse notches ≈ 100)
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
    let delta = -e.deltaY * unit;
    // Pinches come as small deltas: 100 × the logarithm of the finger spread.
    if (pinch) delta *= 4 * TRACKPAD_PINCH_GAIN;
    const amount = Math.max(-1.5, Math.min(1.5, delta * 0.0025));
    this.handler?.onZoom?.(amount, e.clientX, e.clientY);
  };

  private trackpadPinch = (e: Event): void => {
    e.preventDefault();
    const g = e as Event & { scale: number; clientX: number; clientY: number };
    if (!this.enabled || navigator.maxTouchPoints > 0 || !(g.scale > 0)) return;
    this.any();
    if (e.type === 'gesturestart') this.pinchScale = g.scale;
    const amount = Math.log(g.scale / this.pinchScale) * TRACKPAD_PINCH_GAIN;
    this.pinchScale = g.scale;
    if (amount) this.handler?.onZoom?.(amount, g.clientX, g.clientY);
  };

  private keyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable))
      return;
    // While Cmd is held, Macs never report other keys going up: a key kept from
    // a shortcut (Cmd and +) would act for ever.
    if (e.metaKey) this.keys.clear();
    else this.keys.add(e.code);
    this.onKeyDown?.(e);
    if (e.code.startsWith('Key') || e.code.startsWith('Arrow') || e.code === 'Space') this.any();
  };

  private keyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };
}
