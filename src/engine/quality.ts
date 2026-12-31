export type QualityTier = 'low' | 'medium' | 'high';

/** Lightest first. */
export const QUALITY_TIERS: readonly QualityTier[] = ['low', 'medium', 'high'];

export function isQualityTier(v: unknown): v is QualityTier {
  return QUALITY_TIERS.includes(v as QualityTier);
}

export interface QualitySettings {
  tier: QualityTier;
  /** Max device pixel ratio. */
  maxPixelRatio: number;
  /** 3D Tiles screen-space error target in CSS px (scaled by the pixel ratio). Larger = coarser. */
  tilesErrorTarget: number;
  /** MSAA samples for the HDR buffer. */
  msaa: number;
  bloom: boolean;
  /** Largest radius of the glow and diffraction spikes around bright points, CSS px. */
  glare: number;
  /** Lens-flare ghosts from the Sun and very bright stars. */
  lensFlare: boolean;
  /** Fraction of the star catalogue drawn (0..1). */
  starFraction: number;
  /** Most asteroids drawn. */
  asteroids: number;
  /** Sphere tessellation for planets. */
  sphereSegments: number;
  /** Atmosphere ray-march samples. */
  atmosphereSteps: number;
}

export const QUALITY_PRESETS: Record<QualityTier, QualitySettings> = {
  low: {
    tier: 'low',
    maxPixelRatio: 1,
    tilesErrorTarget: 24,
    msaa: 0,
    bloom: false,
    glare: 45,
    lensFlare: false,
    starFraction: 0.35,
    asteroids: 12_000,
    sphereSegments: 64,
    atmosphereSteps: 6,
  },
  medium: {
    tier: 'medium',
    maxPixelRatio: 1.25,
    tilesErrorTarget: 16,
    msaa: 2,
    bloom: true,
    glare: 85,
    lensFlare: true,
    starFraction: 0.7,
    asteroids: 25_000,
    sphereSegments: 128,
    atmosphereSteps: 9,
  },
  high: {
    tier: 'high',
    maxPixelRatio: 1.5,
    tilesErrorTarget: 12,
    msaa: 2,
    bloom: true,
    glare: 120,
    lensFlare: true,
    starFraction: 1,
    asteroids: 40_000,
    sphereSegments: 192,
    atmosphereSteps: 12,
  },
};

/** A first guess for a device, before any frame rate has been measured. */
export function deviceTier(d: { mobile: boolean; cores: number }): QualityTier {
  if (d.mobile) return d.cores >= 8 ? 'medium' : 'low';
  return d.cores >= 8 ? 'high' : 'medium';
}

/**
 * A tier's settings on this device. Phones: no MSAA and at most 1.5× resolution
 * (GPU memory, not just speed), but never less than 1.5× on high-density
 * screens whatever the tier — a 1× render stretched over a 3× screen looks
 * blocky — and a smooth globe. The dynamic resolution then trades sharpness for
 * a steady 30 fps. High chosen by hand is sharper still.
 */
export function settingsFor(
  tier: QualityTier,
  d: { mobile: boolean; dpr: number; chosen: boolean },
): QualitySettings {
  const q = QUALITY_PRESETS[tier];
  if (!d.mobile) return q;
  return {
    ...q,
    msaa: 0,
    maxPixelRatio: Math.min(d.dpr, d.chosen && tier === 'high' ? 2 : 1.5),
    sphereSegments: Math.max(q.sphereSegments, 128),
  };
}
