// Runtime exports of 3d-tiles-renderer that are missing from its bundled typings.
import type { ImageOverlay } from '3d-tiles-renderer/plugins';

declare module '3d-tiles-renderer/plugins' {
  export class GeneratedSurfacePlugin {
    constructor(options?: {
      overlay?: ImageOverlay | null;
      projection?: 'ellipsoid' | 'source' | string;
      endCaps?: boolean;
      center?: boolean;
      useRecommendedSettings?: boolean;
      applyOverlayTexture?: boolean;
    });
  }
}
