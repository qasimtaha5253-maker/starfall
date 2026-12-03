/// <reference lib="webworker" />
/**
 * Parses public/data/stars.bin off the main thread and transfers typed arrays
 * back. See scripts/build-stars.mjs for the binary layout.
 */
import { parseStarBinary } from './starBinary';
import { applyGaiaMotion, parseGaiaMotion } from './starMotion';

self.onmessage = async (e: MessageEvent<{ url: string; gaiaUrl: string }>) => {
  try {
    const gaia = fetch(e.data.gaiaUrl)
      .then((r) =>
        r.ok && r.headers.get('content-type')?.includes('html') !== true ? r.arrayBuffer() : null,
      )
      .catch(() => null);
    const res = await fetch(e.data.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = parseStarBinary(await res.arrayBuffer());
    // Gaia DR3 proper motions / radial velocities (optional: HYG values otherwise).
    let gaiaStars = 0;
    const gaiaBuf = await gaia;
    if (gaiaBuf) {
      try {
        gaiaStars = applyGaiaMotion(
          parsed.positions,
          parsed.velocities,
          parsed.flags,
          parseGaiaMotion(gaiaBuf),
        );
      } catch (err) {
        console.warn('[starfall] Gaia DR3 star motions unreadable — using HYG values', err);
      }
    }
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, ...parsed, gaiaStars }, [
      parsed.positions.buffer,
      parsed.absMag.buffer,
      parsed.colors.buffer,
      parsed.flags.buffer,
      parsed.velocities.buffer,
    ]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: String(err) });
  }
};
