/**
 * Keeps the overlay on screen on phones.
 *
 * iOS Safari ignores `user-scalable=no` and zooms the page on pinch (if a
 * gesture escapes the canvas) or when an input with a font size under 16 px
 * is focused. A zoomed page leaves the fixed overlay partly or wholly outside
 * the visible area. We block page-zoom gestures, and if the visual viewport is
 * zoomed or shifted anyway, the overlay is transformed to cover exactly the
 * visible area until the zoom is undone.
 */
export interface ViewportState {
  scale: number;
  offsetLeft: number;
  offsetTop: number;
}

/** CSS transform that maps the layout viewport onto the visible (zoomed) area. */
export function overlayTransform(v: ViewportState): string {
  if (Math.abs(v.scale - 1) < 0.01 && Math.abs(v.offsetLeft) < 1 && Math.abs(v.offsetTop) < 1) return '';
  const k = 1 / v.scale;
  return `translate(${v.offsetLeft.toFixed(1)}px, ${v.offsetTop.toFixed(1)}px) scale(${k.toFixed(4)})`;
}

/** Latest visual-viewport state (diagnostics). */
export const viewportInfo: ViewportState = { scale: 1, offsetLeft: 0, offsetTop: 0 };

export function installViewportGuard(roots: HTMLElement[]): void {
  // Safari-only gesture events: stop page pinch-zoom outright.
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  }
  // A second finger landing outside the canvas must not zoom the page either.
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) e.preventDefault();
    },
    { passive: false },
  );
  // Double-tap zoom on overlay controls.
  let lastTouchEnd = 0;
  document.addEventListener(
    'touchend',
    (e) => {
      const now = Date.now();
      const t = e.target as HTMLElement | null;
      if (now - lastTouchEnd < 300 && !t?.closest('input, textarea')) e.preventDefault();
      lastTouchEnd = now;
    },
    { passive: false },
  );

  const vv = window.visualViewport;
  if (!vv) return;
  const apply = () => {
    viewportInfo.scale = vv.scale;
    viewportInfo.offsetLeft = vv.offsetLeft;
    viewportInfo.offsetTop = vv.offsetTop;
    const tr = overlayTransform(viewportInfo);
    for (const el of roots) {
      el.style.transformOrigin = '0 0';
      el.style.transform = tr;
    }
    // A layout scroll (e.g. after the keyboard closes) leaves fixed content offset: undo it.
    // Not while typing: iOS scrolls to keep the focused input above the keyboard.
    const typing = document.activeElement instanceof HTMLInputElement;
    if (!typing && vv.scale <= 1.01 && (window.scrollX !== 0 || window.scrollY !== 0)) window.scrollTo(0, 0);
  };
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', apply);
  // Once the keyboard closes, settle any scroll it caused.
  document.addEventListener('focusout', () => setTimeout(apply, 50));
  apply();
}
