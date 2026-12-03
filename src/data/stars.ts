import type { StarArrays } from './starBinary';

/** A named star from public/data/stars.json. */
export interface NamedStar {
  /** Index into the star arrays. */
  i: number;
  /** Display name (proper name or Bayer designation). */
  n: string;
  /** Bayer/Flamsteed designation, e.g. "α CMa". */
  d: string;
  con: string;
  /** Apparent magnitude from Earth. */
  m: number;
  /** Absolute magnitude. */
  M: number;
  /** Spectral type. */
  s: string;
  /** Distance, light-years. */
  ly: number;
  ra: number;
  dec: number;
  hip: string | null;
}

export interface StarCatalog extends StarArrays {
  names: NamedStar[];
  /** Stars whose motion comes from Gaia DR3 (0 if stars-gaia.bin was unavailable). */
  gaiaStars: number;
}

let catalogPromise: Promise<StarCatalog> | null = null;

/** Loads the HYG-derived star catalogue; binary parsing runs in a Web Worker. */
export function loadStarCatalog(): Promise<StarCatalog> {
  if (catalogPromise) return catalogPromise;
  const base = import.meta.env.BASE_URL;
  const arrays = new Promise<StarArrays & { gaiaStars: number }>((resolve, reject) => {
    const worker = new Worker(new URL('./starWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (
      e: MessageEvent<({ ok: true; gaiaStars: number } & StarArrays) | { ok: false; error: string }>,
    ) => {
      worker.terminate();
      if (e.data.ok) resolve(e.data);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage({
      url: new URL(`${base}data/stars.bin`, location.href).href,
      gaiaUrl: new URL(`${base}data/stars-gaia.bin`, location.href).href,
    });
  });
  const names = fetch(`${base}data/stars.json`).then((r) => (r.ok ? (r.json() as Promise<NamedStar[]>) : []));
  catalogPromise = Promise.all([arrays, names]).then(([a, n]) => ({ ...a, names: n }));
  return catalogPromise;
}
