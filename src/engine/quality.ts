export type QualityTier = 'low' | 'medium' | 'high';

export interface QualitySettings {
  tier: QualityTier;
  /** Max device pixel ratio. */
  maxPixelRatio: number;
  /** 3D Tiles screen-space error target (px). Larger = coarser. */
  tilesErrorTarget: number;
  bloom: boolean;
  /** Fraction of the star catalogue drawn (0..1). */
  starFraction: number;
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
    bloom: false,
    starFraction: 0.35,
    sphereSegments: 64,
    atmosphereSteps: 6,
  },
  medium: {
    tier: 'medium',
    maxPixelRatio: 1.5,
    tilesErrorTarget: 16,
    bloom: true,
    starFraction: 0.7,
    sphereSegments: 128,
    atmosphereSteps: 9,
  },
  high: {
    tier: 'high',
    maxPixelRatio: 2,
    tilesErrorTarget: 8,
    bloom: true,
    starFraction: 1,
    sphereSegments: 192,
    atmosphereSteps: 12,
  },
};
