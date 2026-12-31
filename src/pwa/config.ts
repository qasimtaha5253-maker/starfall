import type { VitePWAOptions } from 'vite-plugin-pwa';

export const TEXTURE_CACHE = 'starfall-textures';
export const DATA_CACHE = 'starfall-data';
export const FONT_CACHE = 'starfall-fonts';

/** Our own textures, and our own catalogues. (Workbox matches a pattern like these on our origin only.) */
export const TEXTURE_URL = /\/textures\/.+\.(?:jpe?g|png|webp)$/;
export const DATA_URL = /\/data\/.+\.(?:bin|json)$/;

/** Google Fonts (open-source fonts, meant to be cached). */
export const FONT_URL = /^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//;

const DAY = 86_400;

/**
 * Installable app and service worker.
 *
 * - The page itself always comes from the network when there is one, so a
 *   reload shows the newest version; without a network the saved one opens.
 * - Scripts, styles and icons are saved on the first visit.
 * - Textures and catalogues are saved as they are used. Catalogues come from
 *   the network first: their format belongs to the version of the app.
 * - Nothing from Google's map services is ever stored (their terms forbid it):
 *   no rule matches another origin except the web fonts, and /api is left out.
 */
export const pwaOptions: Partial<VitePWAOptions> = {
  // Registered by src/pwa/register.ts, once the scene has loaded.
  injectRegister: false,
  // The icons are already in globPatterns below.
  includeManifestIcons: false,
  manifest: {
    id: '/',
    name: 'Starfall',
    short_name: 'Starfall',
    description: 'Fly from a street on Earth to the edge of the observable universe.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#02040a',
    categories: ['education', 'entertainment'],
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['index.html', 'assets/*.{js,css}', 'icons/*.{svg,png}', 'data/CREDITS.md'],
    // Only needed for Google's 3D tiles, which need a network anyway.
    globIgnores: ['assets/draco_*'],
    maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
    cleanupOutdatedCaches: true,
    // Take charge of the first visit; later versions wait until the app is closed.
    clientsClaim: true,
    skipWaiting: false,
    // "/" must not be answered from the saved copy while there is a network.
    directoryIndex: null as unknown as string,
    navigateFallback: null,
    runtimeCaching: [
      {
        urlPattern: ({ request, url, sameOrigin }) =>
          sameOrigin && request.mode === 'navigate' && !url.pathname.startsWith('/api/'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'starfall-page',
          networkTimeoutSeconds: 5,
          matchOptions: { ignoreSearch: true },
          expiration: { maxEntries: 4 },
          cacheableResponse: { statuses: [200] },
          precacheFallback: { fallbackURL: 'index.html' },
        },
      },
      {
        // Scripts of a newer version, until its own service worker takes over.
        urlPattern: /\/assets\/.+\.(?:js|css)$/,
        handler: 'CacheFirst',
        options: {
          cacheName: 'starfall-assets',
          expiration: { maxEntries: 30, maxAgeSeconds: 30 * DAY },
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: TEXTURE_URL,
        handler: 'StaleWhileRevalidate',
        options: {
          cacheName: TEXTURE_CACHE,
          // Our files are the same for everyone, whatever headers they were asked for with.
          matchOptions: { ignoreVary: true },
          expiration: { maxEntries: 90, purgeOnQuotaError: true },
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: DATA_URL,
        handler: 'NetworkFirst',
        options: {
          cacheName: DATA_CACHE,
          matchOptions: { ignoreVary: true },
          networkTimeoutSeconds: 10,
          expiration: { maxEntries: 40, purgeOnQuotaError: true },
          cacheableResponse: { statuses: [200] },
        },
      },
      {
        urlPattern: FONT_URL,
        handler: 'StaleWhileRevalidate',
        options: {
          cacheName: FONT_CACHE,
          expiration: { maxEntries: 20 },
          cacheableResponse: { statuses: [0, 200] },
        },
      },
    ],
  },
};
