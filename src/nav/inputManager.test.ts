// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAG_DELAY_MS, InputManager, type GestureHandler } from './InputManager';
import type { PinchUpdate } from './pinchGesture';

/** Records every gesture callback. */
function recorder() {
  const calls: string[] = [];
  const pinches: PinchUpdate[] = [];
  const h: GestureHandler = {
    onDragStart: (_b, x, y) => calls.push(`dragStart ${x},${y}`),
    onDrag: () => calls.push('drag'),
    onDragEnd: () => calls.push('dragEnd'),
    onDragCancel: () => calls.push('dragCancel'),
    onPinchStart: () => calls.push('pinchStart'),
    onPinch: (u) => {
      pinches.push(u);
      calls.push(`pinch ${u.mode ?? '-'}`);
    },
    onPinchEnd: () => calls.push('pinchEnd'),
    onTap: () => calls.push('tap'),
    onDoubleTap: () => calls.push('doubleTap'),
    onZoom: () => calls.push('zoom'),
  };
  return { calls, pinches, h, has: (p: string) => calls.some((c) => c.startsWith(p)) };
}

let el: HTMLDivElement;
let input: InputManager;

function send(type: string, id: number, x: number, y: number, pointerType = 'touch') {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, { pointerId: id, clientX: x, clientY: y, button: 0, pointerType });
  el.dispatchEvent(e);
}
const down = (id: number, x: number, y: number) => send('pointerdown', id, x, y);
const move = (id: number, x: number, y: number) => send('pointermove', id, x, y);
const up = (id: number, x: number, y: number) => send('pointerup', id, x, y);
const wait = (ms: number) => vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
  });
  el = document.createElement('div');
  Object.assign(el, {
    setPointerCapture: () => undefined,
    releasePointerCapture: () => undefined,
    hasPointerCapture: () => false,
  });
  document.body.appendChild(el);
  input = new InputManager(el);
});

afterEach(() => {
  input.dispose();
  el.remove();
  vi.useRealTimers();
});

describe('touch input: one finger pans, two fingers zoom / rotate / tilt', () => {
  it('a one-finger drag only pans — and waits a moment for a possible second finger', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 100, 300);
    wait(16);
    move(1, 103, 302); // small and early: not yet a pan
    expect(r.has('dragStart')).toBe(false);
    for (let i = 2; i <= 12; i++) {
      wait(16);
      move(1, 100 + i * 6, 300 + i * 4);
    }
    up(1, 172, 348);
    expect(r.calls[0]).toBe('dragStart 100,300'); // from where the finger touched down
    expect(r.has('drag')).toBe(true);
    expect(r.has('pinch')).toBe(false);
    expect(r.has('zoom')).toBe(false);
    expect(r.has('doubleTap')).toBe(false);
    expect(input.gesture).toBe('pan');
  });

  it('a second finger landing soon after the first never lets the first one pan', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 150, 400);
    wait(30);
    move(1, 152, 398);
    wait(30);
    down(2, 260, 402); // staggered by 60 ms
    for (let i = 1; i <= 15; i++) {
      wait(16);
      move(1, 152, 398 - i * 8);
      move(2, 260 + (i % 2), 402 - i * 8);
    }
    wait(20);
    expect(r.has('dragStart')).toBe(false);
    expect(r.has('pinch tilt')).toBe(true);
    expect(r.pinches.every((u) => u.mode === null || u.mode === 'tilt')).toBe(true);
    expect(input.gesture).toBe('tilt');
  });

  it('a second finger after the first has started panning undoes that pan', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 150, 400);
    for (let i = 1; i <= 6; i++) {
      wait(16);
      move(1, 150, 400 - i * 4); // 24 px: the pan has started
    }
    expect(r.has('dragStart')).toBe(true);
    wait(80); // ≈ 180 ms after the first touch
    down(2, 260, 380);
    expect(r.calls).toContain('dragCancel');
    expect(r.calls).not.toContain('dragEnd');
    expect(r.has('pinchStart')).toBe(true);
  });

  it('a late second finger ends the pan normally (no undo)', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 150, 400);
    for (let i = 1; i <= 30; i++) {
      wait(16);
      move(1, 150 + i * 3, 400);
    }
    down(2, 300, 420);
    expect(r.calls).toContain('dragEnd');
    expect(r.calls).not.toContain('dragCancel');
  });

  it('a slightly diagonal two-finger drag with natural spread is a tilt, nothing else', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 140, 500);
    down(2, 250, 505);
    for (let i = 1; i <= 20; i++) {
      wait(16);
      move(1, 140 + i * 2.5, 500 - i * 7);
      move(2, 250 + i * 3.6, 505 - i * 6.6); // drifting apart a little, ~20° off vertical
    }
    wait(20);
    up(1, 190, 360);
    up(2, 322, 373);
    const modes = new Set(r.pinches.map((u) => u.mode).filter(Boolean));
    expect([...modes]).toEqual(['tilt']);
    expect(r.has('drag')).toBe(false);
  });

  it('a tap followed quickly by a drag pans; it is not a double-tap zoom', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 200, 300);
    wait(60);
    up(1, 200, 300);
    wait(120);
    down(1, 201, 301);
    for (let i = 1; i <= 8; i++) {
      wait(16);
      move(1, 201 + i * 6, 301);
    }
    up(1, 249, 301);
    expect(r.calls).toContain('tap');
    expect(r.has('doubleTap')).toBe(false);
    expect(r.has('dragStart')).toBe(true);
  });

  it('after a pinch, the finger left on the screen does not pan', () => {
    const r = recorder();
    input.handler = r.h;
    down(1, 150, 400);
    down(2, 250, 400);
    for (let i = 1; i <= 10; i++) {
      wait(16);
      move(1, 150 - i * 5, 400);
      move(2, 250 + i * 5, 400);
    }
    wait(20);
    up(2, 300, 400);
    for (let i = 1; i <= 10; i++) {
      wait(DRAG_DELAY_MS / 5);
      move(1, 100 + i * 8, 400);
    }
    expect(r.has('dragStart')).toBe(false);
    expect(r.has('pinch zoom')).toBe(true);
  });
});

describe('mouse input', () => {
  it('pausing before a drag does not cancel it (press-and-hold is for touch only)', () => {
    const r = recorder();
    let held = 0;
    input.handler = { ...r.h, onLongPress: () => held++ };
    send('pointerdown', 1, 100, 300, 'mouse');
    wait(1500);
    send('pointermove', 1, 140, 300, 'mouse');
    send('pointerup', 1, 140, 300, 'mouse');
    expect(held).toBe(0);
    expect(r.calls).toEqual(['dragStart 100,300', 'drag', 'dragEnd']);
    down(2, 100, 300);
    wait(1500);
    expect(held).toBe(1);
  });
});

describe('trackpad and mouse wheel', () => {
  function wheelRecorder() {
    const zoom: number[] = [];
    const pan: [number, number][] = [];
    input.handler = { onZoom: (a) => zoom.push(a), onPan: (dx, dy) => pan.push([dx, dy]) };
    return { zoom, pan };
  }
  function wheel(deltaX: number, deltaY: number, wheelDeltaY: number, more: WheelEventInit = {}) {
    const e = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true, ...more });
    Object.assign(e, { wheelDeltaY });
    el.dispatchEvent(e);
  }
  function gesture(type: string, scale: number) {
    el.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: 5, clientY: 5 }),
    );
  }
  const key = (type: string, code: string, metaKey = false) =>
    window.dispatchEvent(new KeyboardEvent(type, { code, metaKey }));

  it('a two-finger swipe moves the view with the fingers', () => {
    const r = wheelRecorder();
    wheel(-6, 0, 0);
    wheel(0, 8, -24);
    expect(r.pan).toEqual([
      [6, -0],
      [-0, -8],
    ]);
    expect(r.zoom).toEqual([]);
  });

  it('a mouse wheel zooms, also right after a swipe', () => {
    const r = wheelRecorder();
    wheel(-6, 0, 0);
    wheel(0, -100, 120); // Windows
    wheel(0, -4.000244140625, 12); // Mac
    wheel(0, -3, 120, { deltaMode: 1 }); // Firefox
    wheel(-100, 0, 0, { shiftKey: true });
    expect(r.pan).toHaveLength(1);
    expect(r.zoom.slice(0, 3).every((a) => a > 0)).toBe(true);
  });

  it('a pinch zooms by the same amount in Chrome and in Safari', () => {
    const r = wheelRecorder();
    for (let i = 0; i < 10; i++) wheel(0, -Math.log(2) * 10, 0, { ctrlKey: true });
    const chrome = r.zoom.splice(0).reduce((a, b) => a + b, 0);
    gesture('gesturestart', 1);
    for (let i = 1; i <= 10; i++) gesture('gesturechange', 1 + i / 10);
    gesture('gestureend', 2);
    const safari = r.zoom.splice(0).reduce((a, b) => a + b, 0);
    expect(chrome).toBeCloseTo(2 * Math.log(2), 6);
    expect(safari).toBeCloseTo(chrome, 6);
    // A second pinch starts from scratch.
    gesture('gesturestart', 1);
    expect(r.zoom).toEqual([]);
  });

  it('swipes still zoom where the handler cannot pan', () => {
    const r = wheelRecorder();
    input.handler = { onZoom: (a) => r.zoom.push(a) };
    wheel(-1, -8, 24);
    expect(r.zoom[0]).toBeGreaterThan(0);
  });

  it('a Cmd shortcut leaves no key held down', () => {
    key('keydown', 'KeyW');
    key('keydown', 'MetaLeft', true);
    key('keydown', 'Equal', true); // its keyup never comes on a Mac
    key('keyup', 'MetaLeft');
    expect([...input.keys]).toEqual([]);
    key('keydown', 'Equal');
    expect(input.keys.has('Equal')).toBe(true);
  });
});
