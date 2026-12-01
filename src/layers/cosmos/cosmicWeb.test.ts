import { describe, expect, it } from 'vitest';
import { CELL, generateCosmicWeb, nearWeight, NEAR_RADIUS } from './cosmicWeb';

describe('procedural cosmic web', () => {
  const web = generateCosmicWeb({ seed: 7, nearCount: 40_000, farCount: 20_000, haveNearSurvey: true });

  it('is deterministic and finite', () => {
    const again = generateCosmicWeb({ seed: 7, nearCount: 40_000, farCount: 20_000, haveNearSurvey: true });
    expect(Array.from(again.near.slice(0, 40))).toEqual(Array.from(web.near.slice(0, 40)));
    for (const v of web.near.slice(0, 4000)) expect(Number.isFinite(v)).toBe(true);
  });

  it('hits its point budgets', () => {
    expect(web.near.length / 4).toBeGreaterThan(30_000);
    expect(web.near.length / 4).toBeLessThan(50_000);
    expect(web.far.length / 4).toBeGreaterThan(19_000);
  });

  it('leaves the surveyed nearby universe to 2MRS, except the Zone of Avoidance', () => {
    expect(nearWeight(0.2, 0.05, 0.1, true)).toBeLessThan(0.05);
    expect(nearWeight(0.25, 0, 0.002, true)).toBeGreaterThan(0.5); // behind the Galactic plane
    expect(nearWeight(1.0, 0.3, 0.3, true)).toBeGreaterThan(0.9);
    expect(nearWeight(0.25, 0.1, 0.1, false)).toBeGreaterThan(0.9);
    let inside = 0;
    for (let i = 0; i < web.near.length; i += 4) {
      const r = Math.hypot(web.near[i], web.near[i + 1], web.near[i + 2]);
      if (r < 0.15) inside++;
      expect(r).toBeLessThan(NEAR_RADIUS + 0.2);
    }
    expect(inside).toBe(0);
  });

  it('is clumpy near us (filaments and voids) and stops at the dark ages', () => {
    // Count points in cells of half the void size: a web is far more uneven than Poisson.
    const counts = new Map<string, number>();
    let n = 0;
    for (let i = 0; i < web.near.length; i += 4) {
      const x = web.near[i];
      const y = web.near[i + 1];
      const z = web.near[i + 2];
      const r = Math.hypot(x, y, z);
      if (r < 0.6 || r > 1.2) continue;
      const k = `${Math.floor(x / (CELL / 2))},${Math.floor(y / (CELL / 2))},${Math.floor(z / (CELL / 2))}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      n++;
    }
    const vals = [...counts.values()];
    const mean = n / vals.length;
    const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
    expect(variance / mean).toBeGreaterThan(3); // Poisson would give ≈ 1
    let maxR = 0;
    for (let i = 0; i < web.far.length; i += 4)
      maxR = Math.max(maxR, Math.hypot(web.far[i], web.far[i + 1], web.far[i + 2]));
    expect(maxR).toBeLessThanOrEqual(44.0001);
    expect(maxR).toBeGreaterThan(40);
  });
});
