import type { WebGLRenderTarget, WebGLRenderer } from 'three';
import type { Layer } from './Layer';

/**
 * Multi-pass renderer: draws layers far → near into the same colour buffer,
 * clearing depth between passes so each layer gets the full depth range for
 * its own scale. Inactive layers are skipped entirely.
 */
export class LayeredRenderer {
  /** Layers in far → near order. */
  readonly layers: Layer[] = [];
  /** Number of layers drawn in the last frame (for diagnostics). */
  drawnLayers = 0;

  constructor(private readonly renderer: WebGLRenderer) {}

  add(layer: Layer): void {
    this.layers.push(layer);
  }

  render(target: WebGLRenderTarget | null = null): void {
    const r = this.renderer;
    const prevAutoClear = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(target);
    r.clear(true, true, true);
    this.drawnLayers = 0;
    for (const layer of this.layers) {
      if (!layer.active) continue;
      r.clearDepth();
      r.render(layer.scene, layer.camera);
      this.drawnLayers++;
    }
    r.autoClear = prevAutoClear;
  }
}
