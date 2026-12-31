import { describe, expect, it } from 'vitest';
import { AutoQuality } from './autoQuality';
import { deviceTier, settingsFor } from './quality';

const base = { dt: 0.1, low: 52, high: 58.5, atMinScale: false, atFullScale: false };
const run = (q: AutoQuality, seconds: number, s: Partial<Parameters<AutoQuality['update']>[0]>) => {
  const changes: string[] = [];
  for (let t = 0; t < seconds; t += 0.1) {
    const c = q.update({ ...base, fps: 60, ...s });
    if (c) changes.push(c);
  }
  return changes;
};

describe('automatic quality', () => {
  it('starts from what the device is', () => {
    expect(deviceTier({ mobile: true, cores: 4 })).toBe('low');
    expect(deviceTier({ mobile: true, cores: 8 })).toBe('medium');
    expect(deviceTier({ mobile: false, cores: 4 })).toBe('medium');
    expect(deviceTier({ mobile: false, cores: 10 })).toBe('high');
  });

  it('steps down only when lowering the resolution was not enough', () => {
    const q = new AutoQuality('high', 'high');
    expect(run(q, 30, { fps: 40 })).toEqual([]);
    expect(run(q, 7, { fps: 40, atMinScale: true })).toEqual(['medium']);
    expect(run(q, 60, { fps: 20, atMinScale: true })).toEqual(['low']);
  });

  it('ignores a short stutter', () => {
    const q = new AutoQuality('high', 'high');
    for (let i = 0; i < 10; i++) {
      expect(run(q, 3, { fps: 30, atMinScale: true })).toEqual([]);
      expect(run(q, 3, { fps: 60 })).toEqual([]);
    }
  });

  it('steps up after a long time with headroom, up to the ceiling', () => {
    const q = new AutoQuality('low', 'medium');
    expect(run(q, 20, { atFullScale: true })).toEqual([]);
    expect(run(q, 200, { atFullScale: true })).toEqual(['medium']);
  });

  it('does not go back to a tier that was too heavy', () => {
    const q = new AutoQuality('medium', 'high');
    expect(run(q, 26, { atFullScale: true })).toEqual(['high']);
    expect(run(q, 7, { fps: 30, atMinScale: true })).toEqual(['medium']);
    expect(run(q, 300, { atFullScale: true })).toEqual([]);
  });
});

describe('tier settings', () => {
  it('leaves computers as they are', () => {
    expect(settingsFor('high', { mobile: false, dpr: 2, chosen: false }).msaa).toBe(2);
    expect(settingsFor('low', { mobile: false, dpr: 2, chosen: false }).maxPixelRatio).toBe(1);
  });

  it('keeps phones sharp but light, and sharper when High is chosen by hand', () => {
    const phone = { mobile: true, dpr: 3 };
    for (const t of ['low', 'medium', 'high'] as const) {
      const q = settingsFor(t, { ...phone, chosen: false });
      expect(q.msaa).toBe(0);
      expect(q.maxPixelRatio).toBe(1.5);
      expect(q.sphereSegments).toBeGreaterThanOrEqual(128);
    }
    expect(settingsFor('high', { ...phone, chosen: true }).maxPixelRatio).toBe(2);
    expect(settingsFor('low', { mobile: true, dpr: 1, chosen: true }).maxPixelRatio).toBe(1);
  });
});
