/** Scale-based level-of-detail helpers. */

/** Hermite smoothstep, clamped. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Projected radius in pixels of a sphere of `radius` at `distance`. */
export function projectedRadiusPx(radius: number, distance: number, pixelsPerRadian: number): number {
  if (distance <= radius) return Number.POSITIVE_INFINITY;
  return Math.asin(radius / distance) * pixelsPerRadian;
}

/**
 * Fade weights for the three body representations:
 *   mesh   (resolved sphere)      – full above `meshFull` px
 *   point  (impostor sprite)      – full below `pointFull` px
 * The bands overlap so the sum never dips (no popping).
 */
export function bodyLodWeights(
  radiusPx: number,
  pointFull = 1.5,
  meshFull = 4,
): { mesh: number; point: number } {
  const mesh = smoothstep(pointFull, meshFull, radiusPx);
  return { mesh, point: 1 - smoothstep(pointFull * 1.5, meshFull * 1.5, radiusPx) };
}

/** Linear-in-log fade: 1 when `value` ≤ lo, 0 when ≥ hi (both > 0). */
export function logFadeOut(value: number, lo: number, hi: number): number {
  return 1 - smoothstep(Math.log(lo), Math.log(hi), Math.log(Math.max(value, 1e-300)));
}

/** Linear-in-log fade: 0 when `value` ≤ lo, 1 when ≥ hi. */
export function logFadeIn(value: number, lo: number, hi: number): number {
  return smoothstep(Math.log(lo), Math.log(hi), Math.log(Math.max(value, 1e-300)));
}
