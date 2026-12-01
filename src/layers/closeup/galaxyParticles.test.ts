import { describe, expect, it } from 'vitest';
import { generateGalaxyParticles } from './galaxyParticles';

const stats = (type: string) => {
  const g = generateGalaxyParticles(type, 4000, 3);
  let maxR = 0;
  let sumZ = 0;
  let sumR = 0;
  for (let i = 0; i < g.count; i++) {
    const x = g.positions[i * 3];
    const y = g.positions[i * 3 + 1];
    const z = g.positions[i * 3 + 2];
    maxR = Math.max(maxR, Math.hypot(x, y));
    sumZ += Math.abs(z);
    sumR += Math.hypot(x, y);
  }
  return { maxR, thickness: sumZ / sumR, g };
};

describe('galaxy particles', () => {
  it('fits spirals inside their diameter as a thin disc', () => {
    const s = stats('Sb');
    expect(s.maxR).toBeLessThanOrEqual(0.55);
    expect(s.thickness).toBeLessThan(0.25);
  });

  it('makes ellipticals round and warm, irregulars clumpy', () => {
    const e = stats('E');
    expect(e.thickness).toBeGreaterThan(0.3);
    let warm = 0;
    for (let i = 0; i < e.g.count; i++) if (e.g.colors[i * 3] > e.g.colors[i * 3 + 2]) warm++;
    expect(warm / e.g.count).toBeGreaterThan(0.9);
    expect(stats('Irr').maxR).toBeLessThan(0.8);
  });

  it('is deterministic for a seed and has finite values', () => {
    const a = generateGalaxyParticles('SBc', 500, 9);
    const b = generateGalaxyParticles('SBc', 500, 9);
    expect(Array.from(a.positions.slice(0, 30))).toEqual(Array.from(b.positions.slice(0, 30)));
    for (const v of a.positions) expect(Number.isFinite(v)).toBe(true);
  });
});
