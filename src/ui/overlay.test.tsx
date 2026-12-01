// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './ErrorBoundary';
import { overlayTransform } from './viewportGuard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('ErrorBoundary', () => {
  it('re-mounts a panel that threw instead of blanking the UI', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // A transient fault: every render fails until it clears (React's own retries fail too).
    let broken = true;
    function Flaky() {
      if (broken) throw new Error('boom');
      return <span id="ok">search bar</span>;
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const errors: string[] = [];
    await act(async () => {
      root.render(
        <div>
          <span id="sibling">toolbar</span>
          <ErrorBoundary name="search" onError={(e) => errors.push(e.message)}>
            <Flaky />
          </ErrorBoundary>
        </div>,
      );
    });
    // The sibling panel is untouched while the failing one recovers.
    expect(host.querySelector('#sibling')).not.toBeNull();
    expect(errors[0]).toBe('boom');
    broken = false;
    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(host.querySelector('#ok')?.textContent).toBe('search bar');
    root.unmount();
    spy.mockRestore();
    vi.useRealTimers();
  });

  it('shows a reload button (never nothing) after repeated failures', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Broken(): never {
      throw new Error('always');
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <ErrorBoundary name="info">
          <Broken />
        </ErrorBoundary>,
      );
    });
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Reload');
    root.unmount();
    spy.mockRestore();
    vi.useRealTimers();
  });
});

describe('overlayTransform', () => {
  it('is a no-op at normal zoom', () => {
    expect(overlayTransform({ scale: 1, offsetLeft: 0, offsetTop: 0 })).toBe('');
  });

  it('maps the overlay onto the visible area when the page is zoomed', () => {
    expect(overlayTransform({ scale: 2, offsetLeft: 100, offsetTop: 40 })).toBe(
      'translate(100.0px, 40.0px) scale(0.5000)',
    );
  });
});
