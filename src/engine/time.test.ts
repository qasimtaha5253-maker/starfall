import { describe, expect, it } from 'vitest';
import {
  DEEP_TIME_YEARS,
  SECONDS_PER_YEAR,
  SimClock,
  calendarYear,
  formatEpoch,
  formatFromNow,
  formatRate,
} from './time';
import { sliderToYears, yearsToSlider } from '../ui/TimeControls';

const NOW = Date.UTC(2026, 11, 3, 22, 14);
const YEAR_MS = SECONDS_PER_YEAR * 1000;

describe('deep-time clock', () => {
  it('runs forwards and backwards at time-lapse rates', () => {
    const c = new SimClock(new Date(NOW));
    c.rate = 100 * SECONDS_PER_YEAR;
    c.tick(1);
    expect((c.ms - NOW) / YEAR_MS).toBeCloseTo(100, 6);
    c.rate = -10_000 * SECONDS_PER_YEAR;
    c.tick(2);
    expect((c.ms - NOW) / YEAR_MS).toBeCloseTo(-19_900, 3);
  });

  it('reaches ±1 million years (beyond the JavaScript Date range) and stops there', () => {
    const c = new SimClock(new Date(NOW));
    c.rate = 100_000 * SECONDS_PER_YEAR;
    for (let i = 0; i < 12; i++) c.tick(1);
    expect((c.ms - NOW) / YEAR_MS).toBeCloseTo(DEEP_TIME_YEARS, 3);
    expect(c.paused).toBe(true);
    expect(c.atLimit).toBe(true);
    expect(Number.isNaN(new Date(c.ms).getTime())).toBe(true); // Date could not hold it
    expect(formatEpoch(c.ms, NOW)).toBe('1,002,026 CE');
    c.setMs(NOW - 2e6 * YEAR_MS);
    expect((c.ms - NOW) / YEAR_MS).toBeCloseTo(-DEEP_TIME_YEARS, 3);
  });

  it('the Solar System follows up to 1 day/s, holds still faster, and stays within its range', () => {
    const c = new SimClock(new Date(NOW));
    c.rate = 86_400;
    c.tick(1);
    expect(c.solarMs).toBe(c.ms);
    expect(c.solarHeld).toBe(false);
    const held = c.solarMs;
    c.rate = 100 * SECONDS_PER_YEAR;
    c.tick(1);
    expect(c.solarMs).toBe(held); // no strobing Earth while the stars drift
    expect(c.solarHeld).toBe(true);
    c.paused = true;
    c.tick(0.016);
    expect(c.solarMs).toBe(c.ms); // catches up once the clock stops
    c.setMs(NOW + 50_000 * YEAR_MS);
    expect(calendarYear(c.solarMs)).toBe(5000); // clamped to astronomy-engine's useful range
    expect(c.solarHeld).toBe(true);
    expect(() => c.astro).not.toThrow();
    c.resetToNow();
    expect(c.rate).toBe(1);
    expect(c.paused).toBe(false);
    expect(c.solarHeld).toBe(false);
  });

  it('formats epochs, offsets and rates', () => {
    expect(formatEpoch(NOW, NOW)).toBe('3 Dec 2026, 22:14 UTC');
    // 10 000 Julian years run 75 days past 10 000 Gregorian ones: Dec 2026 → Feb 12 027.
    expect(formatEpoch(NOW + 10_000 * YEAR_MS, NOW)).toBe('12,027 CE');
    expect(formatEpoch(NOW - 10_000 * YEAR_MS, NOW)).toBe('7,975 BCE');
    expect(formatFromNow(NOW, NOW)).toBe('now');
    expect(formatFromNow(NOW - 12_345.2 * YEAR_MS, NOW)).toBe('−12,345 years');
    expect(formatFromNow(NOW + 1e6 * YEAR_MS, NOW)).toBe('+1.00 million years');
    expect(formatRate(1, false)).toBe('real time');
    expect(formatRate(-10_000 * SECONDS_PER_YEAR, false)).toBe('−10k yr/s');
    expect(formatRate(86_400, true)).toBe('paused');
  });

  it('the time scrubber is a signed log scale with the present in the middle', () => {
    expect(sliderToYears(0)).toBe(0);
    expect(sliderToYears(1)).toBeCloseTo(DEEP_TIME_YEARS, 3);
    expect(sliderToYears(-1)).toBeCloseTo(-DEEP_TIME_YEARS, 3);
    for (const y of [-500_000, -1234, -1, 0, 3, 999, 77_777])
      expect(sliderToYears(yearsToSlider(y))).toBeCloseTo(y, 6);
    expect(yearsToSlider(1000)).toBeCloseTo(0.5, 3); // ±1000 yr ticks sit halfway
  });
});
