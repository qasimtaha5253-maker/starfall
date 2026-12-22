import type { Material, ShaderMaterial, WebGLRenderTarget, WebGLRenderer } from 'three';
import type { Layer } from './Layer';
import { VIEW_BOOST } from './relativity';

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

  private readonly boosted = new WeakSet<Material>();

  /**
   * Hands the traveller's velocity to every custom material of a layer. Only
   * needed once per material, the first time it is drawn at speed: until then
   * the uniform keeps its default, zero.
   */
  private attachBoost(layer: Layer): void {
    layer.scene.traverse((o) => {
      const m = (o as { material?: Material | Material[] }).material;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        if (this.boosted.has(mat)) continue;
        this.boosted.add(mat);
        const sm = mat as ShaderMaterial;
        if (!sm.isShaderMaterial) continue;
        sm.uniforms.uViewBoost = VIEW_BOOST;
        // three.js lists a material's uniforms when it compiles; have it list them again.
        (this.renderer.properties.get(sm) as { uniformsList?: unknown }).uniformsList = null;
      }
    });
  }

  render(target: WebGLRenderTarget | null = null): void {
    const r = this.renderer;
    const prevAutoClear = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(target);
    r.clear(true, true, true);
    this.drawnLayers = 0;
    const moving = VIEW_BOOST.value.lengthSq() > 0;
    for (const layer of this.layers) {
      if (!layer.active) continue;
      if (moving) this.attachBoost(layer);
      r.clearDepth();
      r.render(layer.scene, layer.camera);
      this.drawnLayers++;
    }
    r.autoClear = prevAutoClear;
  }
}
