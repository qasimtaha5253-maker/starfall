import { describe, expect, it } from 'vitest';
import { GLARE_FROM_MAG, glareRadius } from './glare';

describe('glareRadius', () => {
  it('starts at zero and grows with brightness up to the cap', () => {
    expect(glareRadius(6, 100)).toBe(0);
    expect(glareRadius(GLARE_FROM_MAG, 100)).toBe(0);
    expect(glareRadius(0, 100)).toBeGreaterThan(glareRadius(1, 100));
    expect(glareRadius(-26.7, 100)).toBe(100);
  });

  it('is off when the cap is zero', () => {
    expect(glareRadius(-26.7, 0)).toBe(0);
  });
});
