import type { AstroTime } from 'astronomy-engine';
import type { UniverseCamera } from './camera';
import type { Universe } from './Universe';
import type { QualitySettings } from './quality';

/** Everything a layer needs to update itself for one frame. */
export interface FrameContext {
  time: AstroTime;
  /** Real seconds since the previous frame. */
  dt: number;
  universe: Universe;
  camera: UniverseCamera;
  /** Drawing-buffer size in device pixels. */
  width: number;
  height: number;
  aspect: number;
  /** Vertical FOV in degrees (three.js convention). */
  fovY: number;
  /** Device pixels per radian at the screen centre. */
  pixelsPerRadian: number;
  pixelRatio: number;
  quality: QualitySettings;
  /** Largest glow / spike radius around bright points, CSS px (0 = turned off). */
  glare: number;
  /**
   * 0..1 brightness of the daytime sky around the camera (0 in space or at
   * night). Point sources fade as it rises, like stars in daylight.
   */
  skyBrightness: number;
  /** Share of the Sun's disc visible from the camera near Earth (< 1 during a solar eclipse). */
  sunlight: number;
  /**
   * False when nothing beyond the atmosphere can be seen (e.g. looking down at
   * the ground from low altitude); far layers skip themselves entirely.
   */
  skyVisible: boolean;
}
