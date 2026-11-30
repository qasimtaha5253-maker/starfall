/// <reference lib="webworker" />
/**
 * Generates Milky Way particles from the shared density model off the main
 * thread (rejection sampling ~0.3–1 s of CPU for 140k particles).
 */
import { generateMilkyWayParticles } from '../layers/galaxy/milkyWayParticles';

self.onmessage = (e: MessageEvent<{ stars: number; dust: number; seed: number }>) => {
  const p = generateMilkyWayParticles(e.data.stars, e.data.dust, e.data.seed);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(p, [
    p.stars.positions.buffer,
    p.stars.colors.buffer,
    p.stars.sizes.buffer,
    p.dust.positions.buffer,
    p.dust.colors.buffer,
    p.dust.sizes.buffer,
  ]);
};
