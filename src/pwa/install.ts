import { create } from 'zustand';

/** Chromium's event for offering to install the page (not in the DOM typings). */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallState =
  /** Already running as an installed app. */
  | 'installed'
  /** The browser lets us ask. */
  | 'ready'
  /** iPhone / iPad: only through the Share menu. */
  | 'ios'
  /** The browser has no way to install, or hides it in its own menu. */
  | 'unavailable';

let promptEvent: InstallPromptEvent | null = null;

function initial(): InstallState {
  if (typeof window === 'undefined' || typeof matchMedia === 'undefined') return 'unavailable';
  const standalone =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) return 'installed';
  // iPads present themselves as Macs, but a Mac has no touch screen.
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return ios ? 'ios' : 'unavailable';
}

export const useInstall = create<{ state: InstallState }>()(() => ({ state: initial() }));

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // our own button asks, when the user wants it
    promptEvent = e as InstallPromptEvent;
    useInstall.setState({ state: 'ready' });
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    useInstall.setState({ state: 'installed' });
  });
}

export async function installApp(): Promise<void> {
  const e = promptEvent;
  if (!e) return;
  promptEvent = null; // each event can ask once; the browser sends another if declined
  useInstall.setState({ state: 'unavailable' });
  await e.prompt();
}
