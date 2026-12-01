import { describe, expect, it } from 'vitest';
import {
  METERS_PER_AU,
  METERS_PER_LY,
  METERS_PER_MLY,
  METERS_PER_PC,
  SPEED_OF_LIGHT,
  distanceToken,
  formatDistance,
  formatSpeed,
  parseDistance,
} from './units';

describe('constants', () => {
  it('has consistent astronomical constants', () => {
    expect(METERS_PER_LY / METERS_PER_AU).toBeCloseTo(63241.077, 2);
    expect(METERS_PER_PC / METERS_PER_LY).toBeCloseTo(3.26156, 4);
  });
});

describe('formatDistance', () => {
  it.each([
    [1.7, '1.70', 'm'],
    [450, '450', 'm'],
    [12_345, '12.3', 'km'],
    [384_400_000, '384,400', 'km'],
    [METERS_PER_AU, '1.00', 'AU'],
    [39.5 * METERS_PER_AU, '39.5', 'AU'],
    [4.24 * METERS_PER_LY, '4.24', 'ly'],
    [26_670 * METERS_PER_LY, '26.7', 'kly'],
    [2.5 * METERS_PER_MLY, '2.50', 'Mly'],
    [46.5e9 * METERS_PER_LY, '46.5', 'Gly'],
  ])('%d m → %s %s', (m, value, unit) => {
    expect(formatDistance(m)).toEqual({ value, unit });
  });
});

describe('formatSpeed', () => {
  it('chooses sensible units', () => {
    expect(formatSpeed(12).unit).toBe('m/s');
    expect(formatSpeed(7_800).unit).toBe('km/s');
    expect(formatSpeed(7_800).value).toBe('7.80');
    expect(formatSpeed(SPEED_OF_LIGHT * 10)).toEqual({ value: '10.0', unit: 'c' });
    expect(formatSpeed(METERS_PER_LY * 5).unit).toBe('ly/s');
    expect(formatSpeed(METERS_PER_MLY * 2).unit).toBe('Mly/s');
  });
});

describe('parseDistance / distanceToken', () => {
  it('parses unit suffixes', () => {
    expect(parseDistance('450m')).toBe(450);
    expect(parseDistance('12.5km')).toBe(12_500);
    expect(parseDistance('1AU')).toBe(METERS_PER_AU);
    expect(parseDistance('2.1Mly')).toBeCloseTo(2.1 * METERS_PER_MLY, -10);
    expect(parseDistance('banana')).toBeNaN();
  });

  it('round-trips through distanceToken', () => {
    for (const m of [3, 450, 12_000, 4e8, 3 * METERS_PER_AU, 4.2 * METERS_PER_LY, 2.5 * METERS_PER_MLY]) {
      const back = parseDistance(distanceToken(m));
      expect(Math.abs(back - m) / m).toBeLessThan(1e-4);
    }
  });
});

describe('Gly', () => {
  it('round-trips the observable universe through URL tokens', () => {
    const r = 46.5e9 * METERS_PER_LY;
    expect(distanceToken(r)).toBe('46.5Gly');
    expect(parseDistance('46.5Gly') / r).toBeCloseTo(1, 9);
    expect(formatSpeed(3e9 * METERS_PER_LY).unit).toBe('Gly/s');
  });
});
