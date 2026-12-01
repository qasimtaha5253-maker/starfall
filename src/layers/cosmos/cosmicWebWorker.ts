/// <reference lib="webworker" />
/** Generates the procedural cosmic web off the main thread (see cosmicWeb.ts). */
import { generateCosmicWeb, type WebOptions } from './cosmicWeb';

self.onmessage = (e: MessageEvent<WebOptions>) => {
  try {
    const web = generateCosmicWeb(e.data);
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: true, ...web }, [
      web.near.buffer,
      web.far.buffer,
    ]);
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ ok: false, error: String(err) });
  }
};
