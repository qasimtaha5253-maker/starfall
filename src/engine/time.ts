import { AstroTime } from 'astronomy-engine';
import { J2000_MS, MS_PER_JULIAN_YEAR, yearsSinceJ2000 } from '../data/starMotion';

/** How far the clock can go from the real present (years). */
export const DEEP_TIME_YEARS = 1_000_000;
/**
 * Planet positions and Earth's orientation come from astronomy-engine, whose
 * series are meaningful for a few thousand years around J2000: outside
 * 1000 BCE – 5000 CE the Solar System is shown at the nearest limit.
 */
export const SOLAR_MIN_YEARS = -3000;
export const SOLAR_MAX_YEARS = 3000;
/**
 * Above this rate (simulated s per real s: one day per second) the Solar
 * System holds still, so the sky does not strobe with Earth's spin while the
 * stars drift; it catches up when the clock slows or stops.
 */
export const SOLAR_FOLLOW_RATE = 86_400;

export const SECONDS_PER_YEAR = MS_PER_JULIAN_YEAR / 1000;

/** Time-rate presets (simulated seconds per real second). */
export const TIME_RATES = [
  { rate: 1, label: 'Real time', short: '1×' },
  { rate: 60, label: '1 min/s', short: '1 min/s' },
  { rate: 600, label: '10 min/s', short: '10 min/s' },
  { rate: 3_600, label: '1 h/s', short: '1 h/s' },
  { rate: 86_400, label: '1 day/s', short: '1 d/s' },
  { rate: SECONDS_PER_YEAR, label: '1 yr/s', short: '1 yr/s' },
  { rate: 100 * SECONDS_PER_YEAR, label: '100 yr/s', short: '100 yr/s' },
  { rate: 10_000 * SECONDS_PER_YEAR, label: '10k yr/s', short: '10k yr/s' },
  { rate: 100_000 * SECONDS_PER_YEAR, label: '100k yr/s', short: '100k yr/s' },
] as const;

const SOLAR_MIN_MS = J2000_MS + SOLAR_MIN_YEARS * MS_PER_JULIAN_YEAR;
const SOLAR_MAX_MS = J2000_MS + SOLAR_MAX_YEARS * MS_PER_JULIAN_YEAR;

/**
 * Simulation clock. Real time by default; supports pause, time-lapse and
 * reverse rates and deep time (±1 million years). Time is kept as float64 Unix
 * milliseconds, which (unlike `Date`) covers the whole range.
 *
 * Two readings: {@link ms} is the simulated time everything follows (the
 * stars' epoch); {@link astro} / {@link solarMs} drive the Solar System, which
 * is held within astronomy-engine's useful range and holds still during
 * fast playback.
 */
export class SimClock {
  private simMs: number;
  private solar: number;
  /** The real present at start-up: deep time is measured from it. */
  private readonly origin: number;
  /** Simulated seconds per real second (negative runs backwards). */
  rate = 1;
  paused = false;
  /** Set when the clock stops at the ±1 Myr limit. */
  atLimit = false;
  private cached: AstroTime | null = null;

  constructor(start: Date = new Date()) {
    this.simMs = start.getTime();
    this.origin = this.simMs;
    this.solar = this.simMs;
  }

  /** Advance by a real-time delta in seconds. */
  tick(realDtSeconds: number): void {
    if (!this.paused && this.rate !== 0) {
      this.atLimit = false;
      this.setMs(this.simMs + realDtSeconds * 1000 * this.rate);
      if (this.atLimit) this.paused = true;
    }
    this.syncSolar();
  }

  /** Jumps to a simulated time (clamped to ±1 Myr from the present). */
  setMs(ms: number): void {
    const span = DEEP_TIME_YEARS * MS_PER_JULIAN_YEAR;
    const lo = this.origin - span;
    const hi = this.origin + span;
    this.atLimit = ms <= lo || ms >= hi;
    this.simMs = Math.min(hi, Math.max(lo, ms));
    if (!this.fast) this.syncSolar();
  }

  setDate(date: Date): void {
    this.setMs(date.getTime());
  }

  /** Back to the real current time at real-time rate. */
  resetToNow(): void {
    this.rate = 1;
    this.paused = false;
    this.setMs(Date.now());
    this.syncSolar();
  }

  /** True while the Solar System is holding still because the clock runs too fast. */
  get fast(): boolean {
    return !this.paused && Math.abs(this.rate) > SOLAR_FOLLOW_RATE;
  }

  /** True when the Solar System is not at the simulated time (fast playback or outside its range). */
  get solarHeld(): boolean {
    return Math.abs(this.solar - this.simMs) > 60_000;
  }

  private syncSolar(): void {
    if (this.fast) return;
    const s = Math.min(SOLAR_MAX_MS, Math.max(SOLAR_MIN_MS, this.simMs));
    if (s !== this.solar) {
      this.solar = s;
      this.cached = null;
    }
  }

  /** Simulated time, Unix ms (may lie far outside the `Date` range). */
  get ms(): number {
    return this.simMs;
  }

  /** Years since J2000.0 (the stars' epoch). */
  get years(): number {
    return yearsSinceJ2000(this.simMs);
  }

  /** Time the Solar System is shown at, Unix ms. */
  get solarMs(): number {
    return this.solar;
  }

  get date(): Date {
    return new Date(this.solar);
  }

  /** astronomy-engine time for the Solar System (cached until it changes). */
  get astro(): AstroTime {
    if (!this.cached) this.cached = new AstroTime(new Date(this.solar));
    return this.cached;
  }
}

/** Calendar year (astronomical numbering: 0 = 1 BCE) for Unix ms, valid far outside `Date`. */
export function calendarYear(ms: number): number {
  const d = new Date(ms);
  if (!Number.isNaN(d.getTime())) return d.getUTCFullYear();
  return Math.floor(2000 + yearsSinceJ2000(ms));
}

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

/** "3 Dec 2026, 22:14 UTC" near the present; "12,345 CE" / "98,765 BCE" further out. */
export function formatEpoch(ms: number, nowMs: number = Date.now()): string {
  const yearsAway = Math.abs(ms - nowMs) / MS_PER_JULIAN_YEAR;
  const y = calendarYear(ms);
  if (yearsAway < 200 && y > 0) {
    const d = new Date(ms);
    const date = d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    return `${date}, ${time} UTC`;
  }
  return y > 0 ? `${fmtInt(y)} CE` : `${fmtInt(1 - y)} BCE`;
}

/** "now", "+120 years", "−10,319 years", "−1.00 million years". */
export function formatFromNow(ms: number, nowMs: number = Date.now()): string {
  const yrs = (ms - nowMs) / MS_PER_JULIAN_YEAR;
  const a = Math.abs(yrs);
  if (a < 1 / 365.25) return 'now';
  const sign = yrs < 0 ? '−' : '+';
  if (a < 1) return `${sign}${Math.round(a * 365.25)} days`;
  if (a >= 100_000) return `${sign}${(a / 1e6).toFixed(a >= 1e6 - 500 ? 2 : 3)} million years`;
  return `${sign}${fmtInt(a)} years`;
}

/** "−10k yr/s", "1 day/s", "paused". */
export function formatRate(rate: number, paused: boolean): string {
  if (paused) return 'paused';
  const preset = TIME_RATES.find((r) => Math.abs(Math.abs(rate) - r.rate) < 1e-6 * r.rate);
  const sign = rate < 0 ? '−' : '';
  if (preset) return preset.rate === 1 ? (rate < 0 ? 'reverse 1×' : 'real time') : `${sign}${preset.label}`;
  return `${sign}${fmtInt(Math.abs(rate))}×`;
}
