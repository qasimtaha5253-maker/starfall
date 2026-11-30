import { AstroTime } from 'astronomy-engine';

/** Simulation clock. Real time by default; supports pause and time-lapse rates. */
export class SimClock {
  /** Simulated time, ms since Unix epoch (UTC). */
  private simMs: number;
  /** Simulated seconds per real second. */
  rate = 1;
  paused = false;
  private cached: AstroTime | null = null;

  constructor(start: Date = new Date()) {
    this.simMs = start.getTime();
  }

  /** Advance by a real-time delta in seconds. */
  tick(realDtSeconds: number): void {
    if (this.paused || this.rate === 0) return;
    this.simMs += realDtSeconds * 1000 * this.rate;
    this.cached = null;
  }

  setDate(date: Date): void {
    this.simMs = date.getTime();
    this.cached = null;
  }

  /** Jump back to the real current time (keeps the current rate). */
  resetToNow(): void {
    this.setDate(new Date());
  }

  get date(): Date {
    return new Date(this.simMs);
  }

  get ms(): number {
    return this.simMs;
  }

  /** astronomy-engine time object for the current simulated instant (cached per tick). */
  get astro(): AstroTime {
    if (!this.cached) this.cached = new AstroTime(new Date(this.simMs));
    return this.cached;
  }
}
