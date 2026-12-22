export type QualityTier = 'low' | 'medium' | 'high';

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
    sphereSegments: 192,
    atmosphereSteps: 12,
  },
};
