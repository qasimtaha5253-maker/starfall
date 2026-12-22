import {
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Uniform,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import {
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  Pass,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import type { LayeredRenderer } from './LayeredRenderer';
import type { QualitySettings } from './quality';
import { DOPPLER_GLSL, VIEW_BOOST } from './relativity';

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

/** Multiplies the HDR image by an exposure factor (before tone mapping, after bloom). */
class ExposureEffect extends Effect {
  constructor() {
    super(
      'ExposureEffect',
      /* glsl */ `
        uniform float exposure;
        void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
          outputColor = vec4(inputColor.rgb * exposure, inputColor.a);
        }
      `,
      { uniforms: new Map([['exposure', new Uniform(1)]]) },
    );
  }

  set exposure(v: number) {
    this.uniforms.get('exposure')!.value = v;
  }
}

/** One source of lens flare, as seen on screen. */
export interface FlareSource {
  /** Screen position, 0..1 from the lower left. */
  x: number;
  y: number;
  /** 0..1. */
  strength: number;
  /** Linear RGB. */
  color: { r: number; g: number; b: number };
  /** Brightness the pixels there must have, else something is in front of the source. */
  threshold: number;
}

/**
 * Subtle lens flare: a few soft "ghosts" on the line from the source through
 * the picture's centre. The source is hidden by whatever is drawn over it
 * (planets, terrain, buildings), so the picture itself tells if it shows.
 */
class LensFlareEffect extends Effect {
  constructor() {
    super(
      'LensFlareEffect',
      /* glsl */ `
        uniform vec4 flare; // source uv, strength, threshold
        uniform vec3 flareColor;
        vec3 flareGhost(vec2 p, vec2 c, float r) {
          // The colour fringe comes from each colour having its own size.
          vec3 d = length(p - c) / (r * vec3(1.05, 1.0, 0.94));
          return (0.6 + 0.4 * d * d) * smoothstep(1.0, 0.7, d);
        }
        void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
          outputColor = inputColor;
          if (flare.z <= 0.0) return;
          float seen = 0.0;
          for (int i = 0; i < 5; i++) {
            vec2 o = i == 0 ? vec2(0.0) : vec2(i < 3 ? 1.5 : -1.5, (i == 1 || i == 3) ? 1.5 : -1.5);
            vec3 c = texture2D(inputBuffer, flare.xy + o * texelSize).rgb;
            seen += smoothstep(flare.w * 0.5, flare.w, max(c.r, max(c.g, c.b)));
          }
          if (seen <= 0.0) return;
          vec2 k = vec2(aspect, 1.0);
          vec2 p = (uv - 0.5) * k;
          vec2 s = (flare.xy - 0.5) * k;
          vec3 g = flareGhost(p, s * 0.45, 0.016) * vec3(0.8, 0.9, 1.0) * 0.5
            + flareGhost(p, s * -0.28, 0.026) * vec3(0.6, 1.0, 0.8) * 0.45
            + flareGhost(p, s * -0.5, 0.012) * vec3(1.0, 0.85, 0.6) * 0.8
            + flareGhost(p, s * -0.85, 0.045) * vec3(0.55, 0.7, 1.0) * 0.35
            + flareGhost(p, s * -1.25, 0.08) * vec3(1.0, 0.7, 0.55) * 0.2;
          outputColor.rgb += g * flareColor * flare.z * seen * 0.03;
        }
      `,
      {
        uniforms: new Map<string, Uniform>([
          ['flare', new Uniform(new Vector4())],
          ['flareColor', new Uniform(new Vector3())],
        ]),
      },
    );
  }

  set(f: FlareSource | null): void {
    const v = this.uniforms.get('flare')!.value as Vector4;
    if (!f) {
      v.z = 0;
      return;
    }
    v.set(f.x, f.y, f.strength, f.threshold);
    (this.uniforms.get('flareColor')!.value as Vector3).set(f.color.r, f.color.g, f.color.b);
  }
}

const METER_W = 32;
const METER_H = 16;
/** log2 luminance is stored as (log2(L) + LOG_OFFSET) / LOG_RANGE in an 8-bit channel. */
const LOG_OFFSET = 16;
const LOG_RANGE = 24;
/** Pixels darker than this (empty space) are left out of the exposure metering. */
const DARK_LOG2 = -10;

/**
 * Auto-exposure metering: every few frames the HDR frame is reduced to 32×16
 * log-luminance samples and read back asynchronously (no GPU stall).
 */
class MeterPass extends Pass {
  private readonly target = new WebGLRenderTarget(METER_W, METER_H, {
    type: UnsignedByteType,
    depthBuffer: false,
  });
  private readonly material = new ShaderMaterial({
    uniforms: { tSrc: { value: null as Texture | null } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tSrc;
      varying vec2 vUv;
      void main() {
        // 4×4 taps per meter cell: mean log2 luminance, ignoring near-black (space).
        vec2 cell = vec2(${(1 / METER_W).toFixed(6)}, ${(1 / METER_H).toFixed(6)});
        float sum = 0.0;
        float n = 0.0;
        for (int j = 0; j < 4; j++)
          for (int i = 0; i < 4; i++) {
            vec2 uv = vUv + (vec2(float(i), float(j)) - 1.5) * cell * 0.25;
            vec3 c = texture2D(tSrc, uv).rgb;
            float l = log2(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-6));
            if (l > ${DARK_LOG2.toFixed(1)}) { sum += l; n += 1.0; }
          }
        float avg = n > 0.0 ? sum / n : -${LOG_OFFSET.toFixed(1)};
        gl_FragColor = vec4(clamp((avg + ${LOG_OFFSET.toFixed(1)}) / ${LOG_RANGE.toFixed(1)}, 0.0, 1.0), n / 16.0, 0.0, 1.0);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  private readonly meterScene = new Scene();
  private readonly meterCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly buf = new Uint8Array(METER_W * METER_H * 4);
  private frame = 0;
  private pending = false;
  /** Receives the centre-weighted mean log2 luminance and the lit fraction of the frame. */
  onMeasure: ((log2Lum: number, coverage: number) => void) | null = null;
  measuring = true;

  constructor() {
    super('MeterPass');
    this.needsSwap = false;
    const quad = new Mesh(new PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.meterScene.add(quad);
  }

  override render(renderer: WebGLRenderer, inputBuffer: WebGLRenderTarget | null): void {
    if (!this.measuring || !inputBuffer || this.pending || ++this.frame % 5 !== 0) return;
    const prev = renderer.getRenderTarget();
    this.material.uniforms.tSrc.value = inputBuffer.texture;
    renderer.setRenderTarget(this.target);
    renderer.render(this.meterScene, this.meterCam);
    renderer.setRenderTarget(prev);
    this.pending = true;
    renderer
      .readRenderTargetPixelsAsync(this.target, 0, 0, METER_W, METER_H, this.buf)
      .then(() => {
        this.pending = false;
        let sum = 0;
        let wsum = 0;
        let lit = 0;
        for (let y = 0; y < METER_H; y++)
          for (let x = 0; x < METER_W; x++) {
            const i = (y * METER_W + x) * 4;
            const cover = this.buf[i + 1] / 255;
            if (cover < 0.05) continue;
            const u = (x + 0.5) / METER_W - 0.5;
            const v = (y + 0.5) / METER_H - 0.5;
            const w = Math.exp(-(u * u + v * v) / 0.08) * cover; // centre-weighted
            sum += ((this.buf[i] / 255) * LOG_RANGE - LOG_OFFSET) * w;
            wsum += w;
            lit += cover;
          }
        if (wsum > 0) this.onMeasure?.(sum / wsum, lit / (METER_W * METER_H));
        else this.onMeasure?.(Number.NEGATIVE_INFINITY, 0);
      })
      .catch(() => {
        this.pending = false;
      });
  }

  override dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }
}

/**
 * Doppler shift and beaming of everything on screen for a fast observer: each
 * pixel is treated as blackbody light of its own colour temperature, which a
 * Doppler factor D turns into blackbody light at D times that temperature.
 * Runs before bloom, and only while moving at relativistic speed.
 */
class DopplerPass extends Pass {
  private readonly material = new ShaderMaterial({
    uniforms: {
      tSrc: { value: null as Texture | null },
      uViewBoost: VIEW_BOOST,
      /** tan of half the field of view: horizontal, vertical. */
      uTan: { value: new Vector2(1, 1) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      ${DOPPLER_GLSL}
      uniform sampler2D tSrc;
      uniform vec3 uViewBoost;
      uniform vec2 uTan;
      varying vec2 vUv;
      void main() {
        vec4 src = max(texture2D(tSrc, vUv), 0.0);
        vec3 d = normalize(vec3((vUv * 2.0 - 1.0) * uTan, -1.0));
        float dop = sqrt(1.0 - dot(uViewBoost, uViewBoost)) / (1.0 - dot(d, uViewBoost));
        // Colour temperature from the red / blue ratio (Wien's law, relative to 6500 K white).
        float t = 1.0 / clamp(1.0 / 6500.0 + log((src.r + 1e-5) / (src.b + 1e-5)) / 8767.0, 1.0 / 25000.0, 1.0 / 2200.0);
        src.rgb *= vec3(relScreenGain(0.62, t, dop), relScreenGain(0.55, t, dop), relScreenGain(0.45, t, dop));
        gl_FragColor = src;
      }
    `,
    depthTest: false,
    depthWrite: false,
  });

  constructor() {
    super('DopplerPass');
    this.fullscreenMaterial = this.material;
    this.enabled = false;
  }

  /** @param fovY vertical field of view, degrees */
  configure(fovY: number, aspect: number): void {
    this.enabled = VIEW_BOOST.value.lengthSq() > 1e-6;
    const t = Math.tan((fovY * Math.PI) / 360);
    this.material.uniforms.uTan.value.set(t * aspect, t);
  }

  override render(
    renderer: WebGLRenderer,
    inputBuffer: WebGLRenderTarget | null,
    outputBuffer: WebGLRenderTarget | null,
  ): void {
    this.material.uniforms.tSrc.value = inputBuffer?.texture ?? null;
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer);
    renderer.render(this.scene, this.camera);
  }
}

/**
 * Target mean luminance. Typical daylit imagery meters at about this level, so
 * daytime views stay at exposure 1 and only dark (night) views are lifted.
 */
const EXPOSURE_KEY = 0.1;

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
  private effectsKey = '';
  private readonly flare = new LensFlareEffect();
  private readonly exposureEffect = new ExposureEffect();
  private readonly meter = new MeterPass();
  /** Colour shift and beaming at relativistic speed. */
  readonly doppler = new DopplerPass();
  /** Current and metered target exposure. */
  exposure = 1;
  private targetExposure = 1;
  /** Auto-exposure on/off and its range (set per frame by the engine). */
  autoExposure = true;
  exposureRange = { min: 1, max: 2 };
  private skyBrightness = 0;

  constructor(renderer: WebGLRenderer, layered: LayeredRenderer, quality: QualitySettings) {
    this.composer = new EffectComposer(renderer, {
      frameBufferType: HalfFloatType,
      multisampling: quality.msaa,
    });
    this.composer.addPass(new LayeredRenderPass(layered));
    this.composer.addPass(this.meter);
    this.composer.addPass(this.doppler);
    this.meter.onMeasure = (log2Lum, coverage) => {
      // Mostly empty space: nothing to meter, stay at 1.
      const raw = coverage < 0.03 || !Number.isFinite(log2Lum) ? 1 : EXPOSURE_KEY / Math.pow(2, log2Lum);
      this.targetExposure = Math.min(this.exposureRange.max, Math.max(this.exposureRange.min, raw));
    };
    this.bloom = new BloomEffect({
      luminanceThreshold: 0.9,
      luminanceSmoothing: 0.25,
      intensity: 1.1,
      mipmapBlur: true,
      radius: 0.72,
      levels: 8,
    });
    // Khronos PBR Neutral keeps display-referred photo colours (3D tiles) intact
    // below ~0.8 while still compressing HDR highlights (Sun, stars).
    this.toneMapping = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    this.applyQuality(quality);
  }

  /** Rebuilds the effect chain (the last pass added is the one drawn to screen). */
  applyQuality(q: QualitySettings): void {
    this.composer.multisampling = q.msaa;
    const key = `${q.bloom}/${q.lensFlare}`;
    if (this.effectsKey === key) return;
    this.effectsKey = key;
    if (this.effectPass) {
      this.composer.removePass(this.effectPass);
      this.effectPass.dispose();
    }
    // Effects here are not depth-aware; the camera argument is only a placeholder.
    this.effectPass = new EffectPass(
      this.dummyCam,
      ...(q.bloom ? [this.bloom] : []),
      ...(q.lensFlare ? [this.flare] : []),
      this.exposureEffect,
      this.toneMapping,
    );
    this.composer.addPass(this.effectPass);
  }

  /**
   * Bloom follows the scene: in a bright daytime sky only the Sun should bloom,
   * otherwise the sky's glow bleeds over the ground like haze.
   */
  setSkyBrightness(sky: number): void {
    this.skyBrightness = sky;
    this.applyBloomThreshold();
    this.bloom.intensity = 1.1 * (1 - 0.55 * sky);
  }

  /** Bloom threshold in exposed units, so brightening the night doesn't make everything glow. */
  private applyBloomThreshold(): void {
    this.bloom.luminanceMaterial.threshold = (0.9 + 3.5 * this.skyBrightness) / this.exposure;
  }

  /** Eases exposure toward the metered target (eyes adapt to the dark more slowly than to light). */
  private adaptExposure(dt: number): void {
    this.meter.measuring = this.autoExposure;
    const target = this.autoExposure
      ? Math.min(this.exposureRange.max, Math.max(this.exposureRange.min, this.targetExposure))
      : 1;
    const rate = target > this.exposure ? 0.9 : 2.5;
    this.exposure += (target - this.exposure) * (1 - Math.exp(-rate * Math.min(dt, 0.1)));
    this.exposureEffect.exposure = this.exposure;
    this.applyBloomThreshold();
  }

  /** The source of lens flare on screen, if any. */
  setFlare(f: FlareSource | null): void {
    this.flare.set(f);
  }

  setSize(width: number, height: number): void {
    this.composer.setSize(width, height, false);
  }

  render(dt: number): void {
    this.adaptExposure(dt);
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
    this.meter.dispose();
  }
}
