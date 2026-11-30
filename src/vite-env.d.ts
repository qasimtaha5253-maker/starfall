/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Client-side Google Maps Platform key (Map Tiles API), referrer-restricted. */
  readonly VITE_GOOGLE_MAPS_API_KEY?: string;
  /** Optional XYZ imagery URL template used when no Google key is set. */
  readonly VITE_IMAGERY_URL?: string;
  /** Number of zoom levels the imagery source provides (default 16). */
  readonly VITE_IMAGERY_LEVELS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
