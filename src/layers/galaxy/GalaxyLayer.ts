import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  AddEquation,
  OneMinusSrcColorFactor,
  ZeroFactor,
  Points,
  ShaderMaterial,
  Vector3,
  type WebGLRenderer,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { SUN_GALACTIC_LY, raDecDistToGalactic } from '../../engine/frames';
import { logFadeIn, logFadeOut } from '../../engine/lod';
import { METERS_PER_LY } from '../../engine/units';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import type { MilkyWayParticles, ParticleSet } from './milkyWayParticles';
import { MilkyWaySky } from './MilkyWaySky';
import { loadOptionalTexture } from '../../data/assets';

/** A curated nebula / cluster from public/data/objects.json. */
export interface NotableObject {
  name: string;
  ra: number;
  dec: number;
  distLy: number;
  kind: 'emission' | 'open-cluster' | 'snr' | 'planetary' | 'dark' | 'globular' | 'black-hole';
  sizeLy: number;
  color: string;
  wiki: string;
  aliases: string[];
  /** Galactocentric position (ly), filled on load. */
  position?: Vector3;
}

const KIND_CODE: Record<NotableObject['kind'], number> = {
  emission: 0,
  'open-cluster': 1,
  snr: 2,
  planetary: 3,
  dark: 4,
  globular: 5,
  'black-hole': 6,
};

const _cam = new Vector3();

function particleMaterial(dust: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uPPR: { value: 1000 },
      uOpacity: { value: 0 },
      uIntensity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute vec3 aColor;
      attribute float aSize;
      uniform float uPPR;
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = length(mv.xyz);
        float px = aSize / max(dist, 1.0) * uPPR;
        float alpha = uOpacity * smoothstep(aSize * 0.6, aSize * 3.0, dist);
        // Conserve flux when sub-pixel instead of letting points dominate.
        if (px < 1.5) { alpha *= (px * px) / 2.25; px = 1.5; }
        gl_PointSize = min(px, 256.0);
        if (px > 256.0) alpha *= 256.0 * 256.0 / (px * px);
        vColor = aColor;
        vAlpha = alpha;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform float uIntensity;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        ${LOGDEPTH_FRAG}
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float f = exp(-r2 * 4.0) * (1.0 - r2);
        ${dust ? 'gl_FragColor = vec4(vColor * f * vAlpha, 1.0);' : 'gl_FragColor = vec4(vColor * f * vAlpha * uIntensity, 1.0);'}
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    ...(dust
      ? {
          blending: CustomBlending,
          blendEquation: AddEquation,
          blendSrc: ZeroFactor,
          blendDst: OneMinusSrcColorFactor,
        }
      : { blending: AdditiveBlending }),
  });
}

function makePoints(set: ParticleSet, material: ShaderMaterial): Points {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(set.positions, 3));
  g.setAttribute('aColor', new BufferAttribute(set.colors, 3));
  g.setAttribute('aSize', new BufferAttribute(set.sizes, 1));
  const p = new Points(g, material);
  p.frustumCulled = false;
  return p;
}

/**
 * Galactic layer (galactocentric galactic frame, light-years): the Milky Way
 * backdrop from inside, the particle model from outside, and notable nebulae
 * and clusters.
 */
export class GalaxyLayer extends Layer {
  readonly name = 'galaxy';
  readonly unitMeters = METERS_PER_LY;
  readonly sky: MilkyWaySky;
  private readonly starMat = particleMaterial(false);
  private readonly dustMat = particleMaterial(true);
  private starPoints: Points | null = null;
  private dustPoints: Points | null = null;
  private objectPoints: Points | null = null;
  private readonly objectMat: ShaderMaterial;
  objects: NotableObject[] = [];
  /** 0..1 exterior model visibility (for labels / HUD). */
  exterior = 0;
  /** 0..1 interior backdrop visibility. */
  interior = 1;
  /** Camera distance from the Sun (ly). */
  distanceFromSun = 0;

  constructor(
    private readonly renderer: WebGLRenderer,
    skyWidth = 1024,
  ) {
    super();
    this.sky = new MilkyWaySky(skyWidth);
    this.scene.add(this.sky.mesh);
    // Real Milky Way backdrop (ESA Gaia DR2 sky map) when the data step fetched it;
    // otherwise the procedural bake is kept as a local-dev placeholder.
    this.gaiaPending = true;
    void loadOptionalTexture('sky/milkyway.jpg').then((t) => {
      this.gaiaPending = false;
      if (t) this.sky.useGaiaMap(t);
      else
        console.warn(
          '[starfall] ESA Gaia sky map not found — using the procedural Milky Way placeholder. Run `npm run data`.',
        );
    });
    this.objectMat = new ShaderMaterial({
      uniforms: { uPPR: { value: 1000 }, uOpacity: { value: 1 } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aKind;
        uniform float uPPR;
        uniform float uOpacity;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vKind;
        varying float vSeed;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float dist = length(mv.xyz);
          float px = aSize / max(dist, 1e-6) * uPPR;
          float alpha = uOpacity;
          // Below a few pixels, shrink to a faint dot.
          if (px < 3.0) { alpha *= clamp(px / 3.0, 0.15, 1.0); px = 3.0; }
          // Fly-through: fade when the object fills the view.
          alpha *= 1.0 - smoothstep(600.0, 2400.0, px);
          gl_PointSize = min(px, 2048.0);
          vColor = aColor;
          vAlpha = alpha;
          vKind = aKind;
          vSeed = fract(position.x * 0.123 + position.y * 0.456);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        varying vec3 vColor;
        varying float vAlpha;
        varying float vKind;
        varying float vSeed;
        float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1)) + vSeed * 17.0) * 43758.5); }
        float n2(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          ${LOGDEPTH_FRAG}
          vec2 d = gl_PointCoord * 2.0 - 1.0;
          float r = length(d);
          if (r > 1.0) discard;
          float a = 0.0;
          vec3 c = vColor;
          int k = int(vKind + 0.5);
          if (k == 0 || k == 2) {
            // emission nebula / supernova remnant: clumpy cloud
            float n = n2(d * 3.0 + 5.0) * 0.6 + n2(d * 7.0) * 0.4;
            a = smoothstep(1.0, 0.1, r) * (0.35 + 0.9 * n);
            if (k == 2) a *= 0.6 + 0.8 * smoothstep(0.5, 0.9, r) * smoothstep(1.0, 0.9, r) + 0.3 * n;
          } else if (k == 3) {
            // planetary nebula: ring
            a = exp(-pow((r - 0.6) / 0.18, 2.0)) + 0.15 * exp(-r * r * 30.0);
          } else if (k == 1) {
            // Open clusters: their member stars are already in the HYG field;
            // only a faint diffuse glow marks them.
            a = 0.06 * exp(-r * r * 3.0);
          } else if (k == 5) {
            // Globular clusters: smooth, centrally concentrated glow (King-like).
            a = 0.55 / (1.0 + r * r * 40.0) * smoothstep(1.0, 0.6, r);
          } else if (k == 4) {
            a = 0.25 * smoothstep(1.0, 0.3, r) * n2(d * 4.0);
          } else {
            // black hole: dark core, bright photon ring
            a = exp(-pow((r - 0.35) / 0.05, 2.0)) * 1.5 + exp(-r * 3.0) * 0.3;
            if (r < 0.28) a = 0.0;
          }
          gl_FragColor = vec4(c * a * vAlpha, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
  }

  setParticles(p: MilkyWayParticles): void {
    this.starPoints = makePoints(p.stars, this.starMat);
    this.dustPoints = makePoints(p.dust, this.dustMat);
    this.starPoints.renderOrder = 1;
    this.dustPoints.renderOrder = 2;
    this.scene.add(this.starPoints, this.dustPoints);
  }

  setObjects(objects: NotableObject[]): void {
    this.objects = objects;
    const n = objects.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const kind = new Float32Array(n);
    objects.forEach((o, i) => {
      o.position = raDecDistToGalactic(o.ra, o.dec, o.distLy);
      pos.set([o.position.x, o.position.y, o.position.z], i * 3);
      const c = parseInt(o.color.slice(1), 16);
      const lin = (v: number) => Math.pow(v / 255, 2.2) * 1.6;
      col.set([lin((c >> 16) & 255), lin((c >> 8) & 255), lin(c & 255)], i * 3);
      // Black hole: show a symbolic marker ~ 0.02 ly wide
      size[i] = o.kind === 'black-hole' ? 0.02 : o.sizeLy;
      kind[i] = KIND_CODE[o.kind];
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aColor', new BufferAttribute(col, 3));
    g.setAttribute('aSize', new BufferAttribute(size, 1));
    g.setAttribute('aKind', new BufferAttribute(kind, 1));
    if (this.objectPoints) this.scene.remove(this.objectPoints);
    this.objectPoints = new Points(g, this.objectMat);
    this.objectPoints.frustumCulled = false;
    this.objectPoints.renderOrder = 3;
    this.scene.add(this.objectPoints);
  }

  /** True until we know whether the Gaia map exists (don't start the placeholder bake before). */
  private gaiaPending = false;

  update(ctx: FrameContext): void {
    if (!this.gaiaPending) this.sky.bakeStep(this.renderer);
    const cam = ctx.camera;
    _cam.copy(cam.galactic);
    const dSun = _cam.distanceTo(SUN_GALACTIC_LY);
    this.distanceFromSun = dSun;
    const dGc = _cam.length();
    // Inside: baked backdrop; outside: particle model.
    this.interior = logFadeOut(dSun, 1_500, 9_000);
    this.exterior = logFadeIn(dSun, 2_500, 16_000) * logFadeOut(dGc, 4e6, 8e6);
    const sky = 1 - ctx.skyBrightness;
    const objectsOpacity = sky * logFadeOut(dSun, 40_000, 200_000);
    this.active =
      ctx.skyVisible &&
      (this.interior * sky > 0.003 ||
        this.exterior > 0.001 ||
        (this.objects.length > 0 && objectsOpacity > 0.003));
    if (!this.active) return;

    const ppr = ctx.pixelsPerRadian;
    this.sky.update(this.interior * sky, 1e5, 1);
    for (const p of [this.starPoints, this.dustPoints, this.objectPoints]) {
      if (!p) continue;
      p.position.copy(_cam).negate();
    }
    this.starMat.uniforms.uPPR.value = ppr;
    this.starMat.uniforms.uOpacity.value = this.exterior;
    this.starMat.uniforms.uIntensity.value = 0.14;
    this.dustMat.uniforms.uPPR.value = ppr;
    this.dustMat.uniforms.uOpacity.value = this.exterior * 0.6;
    if (this.starPoints) this.starPoints.visible = this.exterior > 0.001;
    if (this.dustPoints) this.dustPoints.visible = this.exterior > 0.001;
    this.objectMat.uniforms.uPPR.value = ppr;
    this.objectMat.uniforms.uOpacity.value = objectsOpacity;
    this.syncCamera(ctx, cam.quatGal, 1e-6, 5e7);
  }

  override dispose(): void {
    super.dispose();
    this.sky.dispose();
  }
}
