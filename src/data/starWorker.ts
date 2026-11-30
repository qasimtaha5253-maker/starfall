/// <reference lib="webworker" />
/**
 * Parses public/data/stars.bin off the main thread and transfers typed arrays
 * back. See scripts/build-stars.mjs for the binary layout.
 */
import { parseStarBinary } from './starBinary';

self.onmessage = async (e: MessageEvent<{ url: string }>) => {
  try {
    const res = await fetch(e.data.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = parseStarBinary(await res.arrayBuffer());
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, ...parsed }, [
      parsed.positions.buffer,
      parsed.absMag.buffer,
      parsed.colors.buffer,
      parsed.flags.buffer,
    ]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: String(err) });
  }
};
