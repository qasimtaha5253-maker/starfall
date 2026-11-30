import { describe, expect, it } from 'vitest';
import { METERS_PER_AU, METERS_PER_LY, METERS_PER_PC } from './units';

describe('units', () => {
  it('has consistent astronomical constants', () => {
    expect(METERS_PER_LY / METERS_PER_AU).toBeCloseTo(63241.077, 2);
    expect(METERS_PER_PC / METERS_PER_LY).toBeCloseTo(3.26156, 4);
  });
});
