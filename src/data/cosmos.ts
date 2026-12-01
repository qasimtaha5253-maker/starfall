/**
 * Observable-universe data: survey galaxies (2MRS, SDSS) built at deploy time
 * by scripts/build-cosmos.mjs, and the procedural cosmic web generated in a
 * worker. Each galaxy is 4 float32: x, y, z (Gly, Sun-centred galactic) and
 * w = log10 luminosity relative to L*.
 */
import type { WebOptions, WebPoints } from '../layers/cosmos/cosmicWeb';

/** Loads a survey file; null (with a console warning) if it was not built. */
export async function loadSurvey(
  name: 'cosmos-2mrs' | 'cosmos-sdss',
  label: string,
): Promise<Float32Array | null> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/${name}.bin`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 16 || buf.byteLength % 16 !== 0) throw new Error('bad size');
    return new Float32Array(buf);
  } catch {
    console.warn(
      `[starfall] ${label} not found — the procedural cosmic web stands in. Run \`npm run data\` to download it.`,
    );
    return null;
  }
}

export function generateWeb(opts: WebOptions): Promise<WebPoints> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../layers/cosmos/cosmicWebWorker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent<({ ok: true } & WebPoints) | { ok: false; error: string }>) => {
      worker.terminate();
      if (e.data.ok) resolve({ near: e.data.near, far: e.data.far });
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage(opts);
  });
}
