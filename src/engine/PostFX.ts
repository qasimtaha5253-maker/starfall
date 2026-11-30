import { HalfFloatType, PerspectiveCamera, type WebGLRenderTarget, type WebGLRenderer } from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  Pass,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import type { LayeredRenderer } from './LayeredRenderer';
import type { QualitySettings } from './quality';

/** First pass of the composer: draws the whole layer stack into the HDR buffer. */
class LayeredRenderPass extends Pass {
  constructor(private readonly layered: LayeredRenderer) {
    super('LayeredRenderPass');
    this.needsSwap = false;
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget | null): void {
    this.layered.render(this.renderToScreen ? null : inputBuffer);
    void renderer;
  }
}

/**
 * HDR pipeline: layers render linear radiance into a half-float buffer, then
 * bloom (Sun, bright stars, city lights) and AgX tone mapping produce the
 * final sRGB image.
 */
export class PostFX {
  readonly composer: EffectComposer;
  private readonly bloom: BloomEffect;
  private effectPass: EffectPass | null = null;
  readonly toneMapping: ToneMappingEffect;
  private readonly dummyCam = new PerspectiveCamera();
  private bloomEnabled: boolean | null = null;

  constructor(renderer: WebGLRenderer, layered: LayeredRenderer, quality: QualitySettings) {
    this.composer = new EffectComposer(renderer, {
      frameBufferType: HalfFloatType,
      multisampling: quality.tier === 'low' ? 0 : 4,
    });
    this.composer.addPass(new LayeredRenderPass(layered));
    this.bloom = new BloomEffect({
      luminanceThreshold: 0.9,
      luminanceSmoothing: 0.25,
      intensity: 1.1,
      mipmapBlur: true,
      radius: 0.72,
      levels: 8,
    });
    this.toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
    this.applyQuality(quality);
  }

  /** Rebuilds the effect chain (the last pass added is the one drawn to screen). */
  applyQuality(q: QualitySettings): void {
    this.composer.multisampling = q.tier === 'low' ? 0 : 4;
    if (this.bloomEnabled === q.bloom) return;
    this.bloomEnabled = q.bloom;
    if (this.effectPass) {
      this.composer.removePass(this.effectPass);
      this.effectPass.dispose();
    }
    // Effects here are not depth-aware; the camera argument is only a placeholder.
    this.effectPass = q.bloom
      ? new EffectPass(this.dummyCam, this.bloom, this.toneMapping)
      : new EffectPass(this.dummyCam, this.toneMapping);
    this.composer.addPass(this.effectPass);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
  }
}
