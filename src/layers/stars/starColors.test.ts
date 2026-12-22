import { describe, expect, it } from 'vitest';
import { bvToRgb } from '../../engine/photometry';
import { STAR_COLOR_SCALES, scalePosition, temperatureFromColor } from './starColors';

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const fromBv = (bv: number) => {
  const [r, g, b] = bvToRgb(bv).map((c) => lin(Math.round(c * 255) / 255));
  return temperatureFromColor(r, g, b);
};

describe('temperatureFromColor', () => {
  it('recovers the temperature behind the catalogue colours', () => {
    for (const bv of [-0.2, 0, 0.3, 0.65, 1, 1.5]) {
      const t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
      expect(Math.abs(fromBv(bv) / t - 1)).toBeLessThan(0.03);
    }
  });

  it('orders Betelgeuse, the Sun and Sirius', () => {
    expect(fromBv(1.85)).toBeLessThan(fromBv(0.65));
    expect(fromBv(0.65)).toBeLessThan(fromBv(0));
  });
});

describe('colour scales', () => {
  it('run from 0 to 1 and clamp outside', () => {
    for (const s of Object.values(STAR_COLOR_SCALES)) {
      expect(scalePosition(s, s.from)).toBe(0);
      expect(scalePosition(s, s.to)).toBe(1);
      const p = s.ticks.map((t) => scalePosition(s, t));
      expect([...p].sort((a, b) => a - b)).toEqual(p);
    }
    expect(scalePosition(STAR_COLOR_SCALES.distance, 1e6)).toBe(1);
    expect(scalePosition(STAR_COLOR_SCALES.magnitude, 20)).toBe(0);
  });

  it('has ticks near the evenly spaced colour stops', () => {
    for (const s of Object.values(STAR_COLOR_SCALES))
      s.ticks.forEach((t, i) => expect(Math.abs(scalePosition(s, t) - i / 4)).toBeLessThan(0.04));
  });
});
