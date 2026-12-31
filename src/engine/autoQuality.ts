import { QUALITY_TIERS, type QualityTier } from './quality';

/** Seconds below the target frame rate, at the lowest resolution, before stepping down. */
const SLOW_S = 6;
/** Seconds of headroom at full resolution before trying the next tier. */
const FAST_S = 25;

export interface AutoQualitySample {
  dt: number;
  fps: number;
  /** Below `low` fps is too slow; above `high` there is headroom. */
  low: number;
  high: number;
  /** The dynamic resolution has nothing left to give up / is at its full size. */
  atMinScale: boolean;
  atFullScale: boolean;
}

/**
 * Picks the quality tier from the measured frame rate. The dynamic resolution
 * reacts first; the tier follows only when that is not enough, or when the
 * device has long had room to spare. A tier that proved too heavy is not tried
 * again, so it never swings back and forth.
 */
export class AutoQuality {
  private slow = 0;
  private fast = 0;

  constructor(
    public tier: QualityTier,
    private ceiling: QualityTier,
  ) {}

  /** Returns the new tier when it should change. */
  update(s: AutoQualitySample): QualityTier | null {
    this.slow = s.atMinScale && s.fps < s.low ? this.slow + s.dt : Math.max(0, this.slow - 2 * s.dt);
    this.fast = s.atFullScale && s.fps > s.high ? this.fast + s.dt : 0;
    if (this.slow >= SLOW_S) return this.stepDown();
    if (this.fast >= FAST_S && QUALITY_TIERS.indexOf(this.tier) < QUALITY_TIERS.indexOf(this.ceiling))
      return this.step(1);
    return null;
  }

  /** The current tier is too much for this device (slow, or out of graphics memory). */
  stepDown(): QualityTier | null {
    const next = this.step(-1);
    if (next) this.ceiling = next;
    return next;
  }

  private step(by: 1 | -1): QualityTier | null {
    this.slow = this.fast = 0;
    const next = QUALITY_TIERS[QUALITY_TIERS.indexOf(this.tier) + by];
    if (!next) return null;
    this.tier = next;
    return next;
  }
}
