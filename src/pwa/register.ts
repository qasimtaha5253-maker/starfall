import { DATA_CACHE, DATA_URL, FONT_CACHE, FONT_URL, TEXTURE_CACHE, TEXTURE_URL } from './config';

/** Catalogues fetched inside workers, which the page's own resource list doesn't show. */
const WORKER_FILES = ['data/stars.bin', 'data/stars-gaia.bin'];

/** Which saved-file cache a URL belongs in, if any: our own files and the web fonts. */
export function cacheFor(url: string, origin: string): string | null {
  const u = new URL(url, origin);
  if (FONT_URL.test(u.href)) return FONT_CACHE;
  if (u.origin !== origin) return null;
  if (TEXTURE_URL.test(u.pathname)) return TEXTURE_CACHE;
  return DATA_URL.test(u.pathname) ? DATA_CACHE : null;
}

/**
 * The first visit loads its textures and catalogues before the service worker
 * exists. Save them now (the browser still has them, so this costs little),
 * and the app works offline from then on.
 */
async function saveFirstVisit(): Promise<void> {
  const urls = new Set(performance.getEntriesByType('resource').map((e) => e.name));
  for (const f of WORKER_FILES) urls.add(new URL(import.meta.env.BASE_URL + f, location.href).href);
  await Promise.all(
    [...urls].map(async (url) => {
      const name = cacheFor(url, location.origin);
      if (!name) return;
      const cache = await caches.open(name);
      if (!(await cache.match(url, { ignoreVary: true }))) await cache.add(url).catch(() => undefined);
    }),
  );
}

/** Registers the service worker once `ready` settles, so it never competes with the first load. */
export function registerServiceWorker(ready: Promise<unknown>): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const first = !navigator.serviceWorker.controller;
  void ready
    .catch(() => undefined)
    .then(() => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`))
    .then(() => navigator.serviceWorker.ready)
    .then(() => (first ? saveFirstVisit() : undefined))
    .catch((e: unknown) => console.warn('[starfall] offline support unavailable:', e));
}
