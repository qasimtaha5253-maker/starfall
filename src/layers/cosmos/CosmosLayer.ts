import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import type { Texture } from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { SUN_GALACTIC_LY } from '../../engine/frames';
import { smoothstep } from '../../engine/lod';
import { METERS_PER_GLY } from '../../engine/units';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { CMB_RADIUS_LY } from './structures';

export type PointSet = 'twoMrs' | 'sdss' | 'near' | 'far';

const CMB_R = CMB_RADIUS_LY / 1e9; // Gly
const log = Math.log10;
/** Fades in between a and b (Gly, log scale) and out between c and d. */
const band = (D: number, a: number, b: number, c: number, d: number) =>
  smoothstep(log(a), log(b), log(D)) * (1 - smoothstep(log(c), log(d), log(D)));

/** Per set: brightness gain, largest point size (CSS px), visibility by camera distance from us (Gly). */
const SETS: Record<
  PointSet,
  { gain: number; maxSize: number; fog: number; phys: number; fade: (D: number) => number }
> = {
  // Real survey galaxies: the highlight of the nearby universe.
  twoMrs: { gain: 3, maxSize: 7, fog: 4, phys: 1e-4, fade: (D) => band(D, 0.03, 0.12, 4, 16) },
  sdss: { gain: 3, maxSize: 6, fog: 4, phys: 1e-4, fade: (D) => band(D, 0.15, 0.6, 9, 30) },
  // Depth fog keeps only the cells nearest the camera bright, so the web reads
  // in 3D instead of averaging out along the line of sight.
  near: { gain: 4, maxSize: 5, fog: 3, phys: 1e-3, fade: (D) => band(D, 0.25, 0.9, 6, 18) },
  far: { gain: 2.6, maxSize: 4, fog: 0, phys: 1e-4, fade: (D) => smoothstep(log(1.5), log(7), log(D)) },
};

function pointMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uScale: { value: 1 },
      uGain: { value: 1 },
      uPpr: { value: 1000 },
      uPixelRatio: { value: 1 },
      uMaxSize: { value: 6 },
      uFog: { value: 0 },
      uPhys: { value: 1e-4 },
      uFalloff: { value: 2 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute vec4 aPoint;
      uniform float uFog;
      uniform float uPhys;
      uniform float uFalloff;
      uniform float uScale;
      uniform float uGain;
      uniform float uPpr;
      uniform float uPixelRatio;
      uniform float uMaxSize;
      varying float vI;
      varying vec3 vCol;
      void main() {
        vec4 mv = modelViewMatrix * vec4(aPoint.xyz, 1.0);
        float d = max(length(mv.xyz), 1e-6);
        // Brightness relative to the current scale, so every zoom level is exposed alike.
        float I = uGain * pow(10.0, aPoint.w) * pow(min(uScale / d, 30.0), uFalloff);
        if (uFog > 0.0) I *= exp(-pow(d / (uFog * uScale), 2.0));
        // Real angular size up close (a galaxy ~100,000 ly; a web clump ~10 Mly).
        float phys = uPhys / d * uPpr / uPixelRatio;
        float size = clamp(max(1.1 + 1.4 * sqrt(I), phys), 1.0, max(uMaxSize, min(phys, 28.0)));
        // Big (close) galaxies spread their light instead of glaring.
        vI = min(I, 1.0) * clamp(phys < 1.2 ? 1.0 : 1.2 / sqrt(phys), 0.25, 1.0);
        // Look-back: nearby galaxies warm white, the young distant universe bluer.
        float r = length(aPoint.xyz);
        vCol = mix(vec3(1.0, 0.88, 0.74), vec3(0.66, 0.76, 1.0), smoothstep(4.0, 30.0, r));
        gl_PointSize = size * uPixelRatio;
        gl_Position = projectionMatrix * mv;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      varying float vI;
      varying vec3 vCol;
      void main() {
        ${LOGDEPTH_FRAG}
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(c, c);
        if (r2 > 1.0) discard;
        float a = exp(-r2 * 3.5) * vI;
        gl_FragColor = vec4(vCol * a, 1.0);
      }
    `,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    transparent: true,
  });
}

/**
 * The universe beyond the Local Volume: survey galaxies (2MRS, SDSS), the
 * procedural cosmic web beyond them, and the cosmic microwave background as
 * a glowing shell at the edge of the observable universe — all centred on
 * the Sun, in Sun-centred galactic axes, units of billions of light-years.
 */
export class CosmosLayer extends Layer {
  readonly name = 'cosmos';
  readonly unitMeters = METERS_PER_GLY;
  private readonly root = new Group();
  private readonly sets = new Map<PointSet, { points: Points; mat: ShaderMaterial }>();
  private readonly shell: Mesh;
  private readonly shellMat: ShaderMaterial;
  /** Camera distance from the Sun (Gly) this frame. */
  distance = 0;
  /** Camera position, Sun-centred galactic, Gly. */
  readonly camGly = new Vector3();
  /** 0..1 visibility of the CMB shell. */
  shellOpacity = 0;
  private time = 0;

  constructor() {
    super();
    this.scene.add(this.root);
    this.shellMat = new ShaderMaterial({
      uniforms: {
        uMap: { value: null as Texture | null },
        uHasMap: { value: 0 },
        uOpacity: { value: 0 },
        uCamInside: { value: 0 },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec3 vDir;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vDir = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        uniform sampler2D uMap;
        uniform float uHasMap;
        uniform float uOpacity;
        uniform float uCamInside;
        varying vec3 vDir;
        varying vec3 vN;
        varying vec3 vV;
        const float PI = 3.141592653589793;
        float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float n3(vec3 p) {
          vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        // Planck's colour scale: blue (colder) → white → orange/red (warmer).
        vec3 ramp(float t) {
          vec3 c1 = vec3(0.0, 0.1, 0.45), c2 = vec3(0.25, 0.55, 0.95), c3 = vec3(0.98, 0.95, 0.88);
          vec3 c4 = vec3(1.0, 0.55, 0.12), c5 = vec3(0.6, 0.06, 0.0);
          return t < 0.25 ? mix(c1, c2, t / 0.25) : t < 0.5 ? mix(c2, c3, (t - 0.25) / 0.25)
               : t < 0.75 ? mix(c3, c4, (t - 0.5) / 0.25) : mix(c4, c5, (t - 0.75) / 0.25);
        }
        void main() {
          ${LOGDEPTH_FRAG}
          vec3 d = normalize(vDir);
          vec3 col;
          if (uHasMap > 0.5) {
            float l = atan(d.y, d.x);
            float b = asin(clamp(d.z, -1.0, 1.0));
            col = texture2D(uMap, vec2((l + PI) / (2.0 * PI), 0.5 + b / PI)).rgb;
          } else {
            // Stand-in when the Planck map is unavailable: random anisotropies.
            float t = n3(d * 6.0) * 0.5 + n3(d * 14.0) * 0.3 + n3(d * 33.0) * 0.2;
            col = ramp(clamp((t - 0.25) * 1.9, 0.0, 1.0));
          }
          // From outside: a glassy ball, brighter at the rim; the far side dimmer.
          float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
          // Inside, only back faces are seen: a faint veil all around us.
          // A faint glowing ball: dim across the face, brighter toward the limb.
          float face = gl_FrontFacing ? (0.05 + 0.4 * rim) : (uCamInside > 0.5 ? 0.4 : 0.04);
          gl_FragColor = vec4(col * face * uOpacity, 1.0);
        }
      `,
      blending: AdditiveBlending,
      side: DoubleSide,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
    this.shell = new Mesh(new SphereGeometry(1, 128, 64), this.shellMat);
    this.shell.scale.setScalar(CMB_R);
    this.shell.frustumCulled = false;
    this.shell.renderOrder = 0;
    this.root.add(this.shell);
  }

  get hasSets(): boolean {
    return this.sets.size > 0;
  }

  setPoints(kind: PointSet, data: Float32Array | null): void {
    const old = this.sets.get(kind);
    if (old) {
      this.root.remove(old.points);
      old.points.geometry.dispose();
      this.sets.delete(kind);
    }
    if (!data || data.length < 4) return;
    const geom = new BufferGeometry();
    geom.setAttribute('aPoint', new Float32BufferAttribute(data, 4));
    // three.js needs a position attribute for the draw range.
    geom.setAttribute('position', new Float32BufferAttribute(new Float32Array((data.length / 4) * 3), 3));
    const mat = pointMaterial();
    const points = new Points(geom, mat);
    points.frustumCulled = false;
    points.renderOrder = 1;
    this.root.add(points);
    this.sets.set(kind, { points, mat });
  }

  setCmbMap(tex: Texture | null): void {
    this.shellMat.uniforms.uMap.value = tex;
    this.shellMat.uniforms.uHasMap.value = tex ? 1 : 0;
  }

  update(ctx: FrameContext): void {
    this.time += ctx.dt;
    // Camera, Sun-centred galactic, Gly (float64 throughout).
    this.camGly.copy(ctx.camera.galactic).sub(SUN_GALACTIC_LY).multiplyScalar(1e-9);
    const D = Math.max(this.camGly.length(), 1e-6);
    this.distance = D;
    const sky = 1 - ctx.skyBrightness;
    // Outside: the full shell. Inside: a faint veil, growing only as we near the edge.
    const inside = D < CMB_R;
    this.shellOpacity =
      (inside
        ? 0.015 * smoothstep(log(30), log(CMB_R), log(D))
        : 0.015 + 0.985 * smoothstep(log(CMB_R), log(CMB_R * 2.2), log(D))) * sky;
    let any = this.shellOpacity > 0.002;
    // Brightness reference scale follows the zoom (an exposure for the cosmos).
    const scale = 0.3 * Math.max(D, 0.03);
    for (const [kind, s] of this.sets) {
      const cfg = SETS[kind];
      const a = cfg.fade(D) * sky;
      s.points.visible = a > 0.002;
      any ||= s.points.visible;
      const u = s.mat.uniforms;
      u.uScale.value = scale;
      u.uGain.value = cfg.gain * a;
      u.uPpr.value = ctx.pixelsPerRadian;
      u.uPixelRatio.value = ctx.pixelRatio;
      u.uMaxSize.value = cfg.maxSize;
      u.uFog.value = cfg.fog;
      u.uPhys.value = cfg.phys;
      // Inside a survey, a sky full of galaxies (gentle falloff); from far away,
      // the inverse square so the dense survey does not glare.
      u.uFalloff.value = kind === 'twoMrs' || kind === 'sdss' ? 1 + smoothstep(log(0.3), log(2), log(D)) : 2;
    }
    this.active = any;
    if (!any) return;
    this.shell.visible = this.shellOpacity > 0.002;
    this.shellMat.uniforms.uOpacity.value = this.shellOpacity;
    this.shellMat.uniforms.uCamInside.value = D < CMB_R ? 1 : 0;
    this.root.position.copy(this.camGly).negate();
    this.root.updateMatrixWorld(true);
    this.syncCamera(ctx, ctx.camera.quatGal, Math.max(D * 1e-6, 1e-7), D + CMB_R * 2.2);
  }
}
