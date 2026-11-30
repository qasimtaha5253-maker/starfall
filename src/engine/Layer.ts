import type { Quaternion } from 'three';
import { PerspectiveCamera, Scene } from 'three';
import type { FrameContext } from './FrameContext';

/**
 * A render layer: one reference frame, one scene, one camera.
 *
 * The layer camera always sits at the origin of the layer's scene (floating
 * origin): `update()` must place every object at `(objectPos − cameraPos)` in
 * the layer's units, computed in float64.
 */
export abstract class Layer {
  abstract readonly name: string;
  /** Metres per scene unit. */
  abstract readonly unitMeters: number;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 1, 10);
  /** Whether this layer contributes anything at the current scale. */
  active = true;

  constructor() {
    this.scene.matrixWorldAutoUpdate = true;
  }

  /** Per-frame update: set `active`, position objects, and call `syncCamera`. */
  abstract update(ctx: FrameContext): void;

  /** Copies the shared orientation/FOV into this layer's camera with layer-specific clip planes. */
  protected syncCamera(ctx: FrameContext, orientation: Quaternion, near: number, far: number): void {
    const cam = this.camera;
    cam.position.set(0, 0, 0);
    cam.quaternion.copy(orientation);
    if (cam.fov !== ctx.fovY || cam.aspect !== ctx.aspect || cam.near !== near || cam.far !== far) {
      cam.fov = ctx.fovY;
      cam.aspect = ctx.aspect;
      cam.near = near;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld(true);
  }

  dispose(): void {
    this.scene.traverse((o) => {
      const mesh = o as {
        geometry?: { dispose(): void };
        material?: { dispose(): void } | { dispose(): void }[];
      };
      mesh.geometry?.dispose();
      const m = mesh.material;
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m?.dispose();
    });
  }
}
