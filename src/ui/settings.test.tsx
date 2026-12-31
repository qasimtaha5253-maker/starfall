// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
})) as unknown as typeof window.matchMedia;

const { useStore } = await import('../state/store');
const { useSettings } = await import('../state/settings');
const { SettingsPanel } = await import('./SettingsPanel');
const { HelpOverlay } = await import('./HelpOverlay');

let root: Root;
let host: HTMLElement;
beforeEach(async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <SettingsPanel />
        <HelpOverlay />
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
const press = (key: string) =>
  act(async () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));

it('chooses and remembers the quality and motion settings', async () => {
  expect(useSettings.getState().quality).toBe('auto');
  await act(async () => button('High').click());
  expect(useSettings.getState().quality).toBe('high');
  expect(localStorage.getItem('starfall.quality')).toBe('high');
  await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(useSettings.getState().reduceMotion).toBe(true);
  expect(localStorage.getItem('starfall.reduceMotion')).toBe('1');
});

it('opens the help with "?", and Esc closes it without reaching the engine', async () => {
  await press('?');
  expect(host.querySelector('[role=dialog][aria-label=Controls]')).not.toBeNull();
  const engine = vi.fn();
  window.addEventListener('keydown', engine);
  await press('Escape');
  window.removeEventListener('keydown', engine);
  expect(useStore.getState().helpOpen).toBe(false);
  expect(engine).not.toHaveBeenCalled();
});
