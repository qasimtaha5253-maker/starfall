import {
  AdditiveBlending,
  Color,
  BufferAttribute,
  BufferGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { SUN_GALACTIC_LY } from '../../engine/frames';
import { bvToRgb } from '../../engine/photometry';
import { METERS_PER_LY } from '../../engine/units';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  POINT_SPRITE_GLSL,
  SPRITE_SHAPE_GLSL,
} from '../shared/glsl';
import { DOPPLER_GLSL } from '../../engine/relativity';
import {
  STAR_COLOR_GLSL,
  STAR_COLOR_MODES,
  STAR_COLOR_SCALES,
  temperatureFromColor,
  type StarColorMode,
} from './starColors';
import { GLARE_FRAG_GLSL, GLARE_VERT_GLSL } from '../shared/glare';

export interface StarData {
  /** Galactic xyz relative to the Sun, light-years (3 per star). */
  positions: Float32Array;
  /** Absolute V magnitude (1 per star). */
  absMag: Float32Array;
  /** Linear RGB (3 per star). */
  colors: Float32Array;
  /** bit0 = the Sun (1 per star). */
  flags?: Uint8Array;
  /** Velocity relative to the Sun, galactic ly per year (3 per star); none = fixed stars. */
  velocities?: Float32Array;
}

const _offset = new Vector3();
const _star = new Vector3();
const SCAN_PER_FRAME = 4000;
/** One parsec squared, in square light-years. */
const PC_LY2 = 3.26156 ** 2;

/**
 * Star field in the galactic frame (light-years). Each star's apparent
 * magnitude is computed on the GPU from its absolute magnitude and its
 * distance to the camera, so constellations look right from Earth and distort
 * correctly as you fly away. Stars move with their real space velocities: the
 * shader places each one at `position + velocity × years since J2000`.
 */
export class StarsLayer extends Layer {
  readonly name = 'stars';
  readonly unitMeters = METERS_PER_LY;
  private points: Points | null = null;
  readonly material: ShaderMaterial;
  /** Overall visibility multiplier (fades the catalogue out beyond its extent). */
  fade = 1;
  /** Number of stars loaded. */
  count = 0;
  private data: StarData | null = null;
  private colorMode: StarColorMode = 'real';
  private brightest = -1;
  private scan = { next: 0, index: -1, mag: Infinity };

  /** Epoch of the star positions: years since J2000.0 (negative = the past). */
  setEpoch(years: number): void {
    this.material.uniforms.uYears.value = years;
  }

  /** Colours the stars by one of their properties instead of their real colour. */
  setColorMode(mode: StarColorMode): void {
    if (mode === this.colorMode) return;
    this.colorMode = mode;
    const u = this.material.uniforms;
    u.uColorMode.value = STAR_COLOR_MODES.indexOf(mode);
    if (mode === 'real') return;
    const s = STAR_COLOR_SCALES[mode];
    u.uScale.value.set(s.from, s.to);
    if (s.log) u.uScale.value.set(Math.log(s.from), Math.log(s.to));
    u.uScaleLog.value = s.log;
    s.stops.forEach((c, i) => (u.uStops.value as Color[])[i].set(c)); // sRGB hex → linear
    this.addTemperatures();
  }

  /** The catalogue's temperatures are worked out the first time that mode is used. */
  private addTemperatures(): void {
    const g = this.points?.geometry;
    const c = this.data?.colors;
    if (this.colorMode !== 'temperature' || !g || !c || g.hasAttribute('aTemp')) return;
    const t = new Float32Array(this.count);
    for (let i = 0; i < t.length; i++) t[i] = temperatureFromColor(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]);
    g.setAttribute('aTemp', new BufferAttribute(t, 1));
  }

  /** Hides one catalogue star (its close-up is drawn in 3D instead); −1 shows all. */
  setHiddenStar(index: number): void {
    this.material.uniforms.uHideIndex.value = index;
  }

  constructor() {
    super();
    this.material = new ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: 1 },
        uLimitMag: { value: 6.2 },
        uMinSize: { value: 1.9 },
        uFade: { value: 1 },
        /** The Sun's star point fades in beyond this distance (ly); closer, the Solar layer draws it. */
        uSunCut: { value: 0.015 },
        /** Catalogue index whose point is hidden (drawn as a 3D star by the close-up layer), −1 = none. */
        uHideIndex: { value: -1 },
        /** Years since J2000.0: stars move by velocity × years. */
        uYears: { value: 0 },
        /** Index into STAR_COLOR_MODES, and that mode's colour scale. */
        uColorMode: { value: 0 },
        uScale: { value: new Vector2(0, 1) },
        uScaleLog: { value: false },
        uStops: { value: Array.from({ length: 5 }, () => new Color()) },
        /** Largest glare radius, CSS px (0 = off). */
        uGlare: { value: 0 },
        /** Half the view, CSS px. */
        uHalfSize: { value: new Vector2(1, 1) },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        ${POINT_SPRITE_GLSL}
        ${DOPPLER_GLSL}
        ${GLARE_VERT_GLSL}
        ${STAR_COLOR_GLSL}
        attribute float aAbsMag;
        attribute vec3 aColor;
        attribute float aFlags;
        attribute vec3 aVel;
        attribute float aTemp;
        uniform float uYears;
        uniform float uPixelRatio;
        uniform float uLimitMag;
        uniform float uMinSize;
        uniform float uFade;
        uniform float uSunCut;
        uniform float uHideIndex;
        uniform float uGlare;
        uniform vec2 uHalfSize;
        varying vec3 vColor;
        varying float vAlpha;
        // Radii in CSS px: core, glare, whole sprite.
        varying vec3 vSize;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position + aVel * uYears, 1.0);
          gl_Position = projectionMatrix * mv;
          float dLy = length(mv.xyz);
          float dPc = max(dLy / 3.26156, 1e-12);
          float mag = aAbsMag + 5.0 * log(dPc) / log(10.0) - 5.0;
          // At speed: stars ahead brighten (and faint ones come into view), those behind fade.
          // A point also shrinks by 1/D² when its light is concentrated, which a sprite can't
          // show. The colour pass brightens the whole screen, so its share is taken off again.
          float screenGain = 1.0;
          float beta2 = dot(uViewBoost, uViewBoost);
          if (beta2 > 1e-7) {
            float dop = (1.0 + dot(normalize(mv.xyz), uViewBoost)) / sqrt(1.0 - beta2);
            mag -= 2.5 * log(max(relPlanckGain(0.55, 6000.0, dop) / (dop * dop), 1e-12)) / log(10.0);
            screenGain = relScreenGain(0.55, 6000.0, dop);
          }
          vec3 s = pointSpriteForMagnitude(mag, uLimitMag, uMinSize);
          float sunCut = mod(aFlags, 2.0) > 0.5 ? smoothstep(uSunCut * 0.5, uSunCut, dLy) : 1.0;
          vAlpha = s.y * uFade * sunCut * (abs(float(gl_VertexID) - uHideIndex) < 0.5 ? 0.0 : 1.0);
          vec3 tint = aColor;
          if (uColorMode == 1) tint = starScaleColor(length(position + aVel * uYears));
          else if (uColorMode == 2) {
            // ly per year is a share of c. No velocity on file: grey.
            float kms = length(aVel) * 299792.458;
            tint = kms > 0.0 ? starScaleColor(kms) : vec3(0.22);
          } else if (uColorMode == 3) tint = starScaleColor(aTemp);
          else if (uColorMode == 4) tint = starScaleColor(aAbsMag);
          vColor = tint * s.z / max(screenGain, 0.05);
          ${LOGDEPTH_VERT}
          float glare = glareRadius(mag, uGlare) * vAlpha;
          if (glare > 0.0) glare *= glareEdge(gl_Position, glare, uHalfSize);
          vSize = vec3(s.x * 0.5, glare, max(s.x * 0.5, glare));
          gl_PointSize = vAlpha > 0.003 ? vSize.z * 2.0 * uPixelRatio : 0.0;
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${SPRITE_SHAPE_GLSL}
        ${GLARE_FRAG_GLSL}
        varying vec3 vColor;
        varying float vAlpha;
        varying vec3 vSize;
        void main() {
          ${LOGDEPTH_FRAG}
          vec2 p = (gl_PointCoord * 2.0 - 1.0) * vSize.z;
          float f = spriteFalloff(p / vSize.x * 0.5 + 0.5);
          if (vSize.y > 1.0) f += glareShape(p, vSize.x, vSize.y);
          if (f * vAlpha < 0.002) discard;
          gl_FragColor = vec4(vColor * f * vAlpha, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
  }

  /**
   * Looks for the star that shines brightest at the camera, a slice of the
   * catalogue per frame (about half a second for all of it).
   */
  private scanBrightest(ctx: FrameContext): void {
    const d = this.data;
    if (!d || ctx.glare === 0) return;
    const n = Math.ceil(this.count * ctx.quality.starFraction);
    const years = this.material.uniforms.uYears.value as number;
    const s = this.scan;
    const end = Math.min(n, s.next + SCAN_PER_FRAME);
    for (let i = s.next; i < end; i++) {
      const mag = this.magnitudeAt(d, i, years);
      if (mag < s.mag) {
        s.mag = mag;
        s.index = i;
      }
    }
    s.next = end;
    if (end < n) return;
    this.brightest = s.index;
    this.scan = { next: 0, index: -1, mag: Infinity };
  }

  /** Apparent magnitude of star `i` at the camera; leaves its camera-relative position (ly) in `_star`. */
  private magnitudeAt(d: StarData, i: number, years: number): number {
    const v = d.velocities;
    const k = i * 3;
    _star.set(
      d.positions[k] + (v ? v[k] * years : 0) + _offset.x,
      d.positions[k + 1] + (v ? v[k + 1] * years : 0) + _offset.y,
      d.positions[k + 2] + (v ? v[k + 2] * years : 0) + _offset.z,
    );
    // The Sun is drawn (and flares) as a body until far away.
    if (d.flags && d.flags[i] & 1) return Infinity;
    return d.absMag[i] + 2.5 * Math.log10(Math.max(_star.lengthSq() / PC_LY2, 1e-24)) - 5;
  }

  /** The brightest star at the camera: direction in galactic axes, magnitude and colour. */
  brightestStar(outDir: Vector3, outColor: Color): number | null {
    const d = this.data;
    const i = this.brightest;
    if (!d || i < 0 || !this.active) return null;
    const mag = this.magnitudeAt(d, i, this.material.uniforms.uYears.value as number);
    outDir.copy(_star).normalize();
    outColor.setRGB(d.colors[i * 3], d.colors[i * 3 + 1], d.colors[i * 3 + 2]);
    return mag;
  }

  setData(data: StarData): void {
    this.data = data;
    this.brightest = -1;
    this.scan = { next: 0, index: -1, mag: Infinity };
    if (this.points) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(data.positions, 3));
    g.setAttribute('aAbsMag', new BufferAttribute(data.absMag, 1));
    g.setAttribute('aColor', new BufferAttribute(data.colors, 3));
    const flags = new Float32Array(data.absMag.length);
    if (data.flags) for (let i = 0; i < flags.length; i++) flags[i] = data.flags[i];
    g.setAttribute('aFlags', new BufferAttribute(flags, 1));
    g.setAttribute(
      'aVel',
      new BufferAttribute(data.velocities ?? new Float32Array(data.absMag.length * 3), 3),
    );
    this.count = data.absMag.length;
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.addTemperatures();
  }

  update(ctx: FrameContext): void {
    const cam = ctx.camera;
    // Distance from the Sun in ly: the catalogue covers the Solar neighbourhood.
    _offset.copy(SUN_GALACTIC_LY).sub(cam.galactic);
    const dSun = _offset.length();
    this.fade = 1 - smooth(8_000, 40_000, dSun);
    const skyFade = 1 - ctx.skyBrightness;
    // Skip entirely in a bright daytime sky or when only ground is in view.
    this.active = this.fade * skyFade > 0.004 && ctx.skyVisible && this.points !== null;
    if (!this.active || !this.points) return;
    this.points.position.copy(_offset);
    // Catalogue is sorted brightest-first, so quality tiers just draw a prefix.
    this.points.geometry.setDrawRange(0, Math.ceil(this.count * ctx.quality.starFraction));
    const u = this.material.uniforms;
    u.uPixelRatio.value = ctx.pixelRatio;
    u.uFade.value = this.fade * skyFade;
    u.uGlare.value = ctx.glare;
    u.uHalfSize.value.set(ctx.width, ctx.height).divideScalar(2 * ctx.pixelRatio);
    this.scanBrightest(ctx);
    this.syncCamera(ctx, cam.quatGal, 1e-9, 1e6);
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Placeholder star field (replaced by the HYG catalogue once loaded). */
export function proceduralStars(n: number, seed = 1): StarData {
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const positions = new Float32Array(n * 3);
  const absMag = new Float32Array(n);
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const r = 1_500 * Math.cbrt(rnd());
    const z = 2 * rnd() - 1;
    const phi = 2 * Math.PI * rnd();
    const q = Math.sqrt(1 - z * z);
    positions[i * 3] = r * q * Math.cos(phi);
    positions[i * 3 + 1] = r * q * Math.sin(phi);
    positions[i * 3 + 2] = r * z * 0.4;
    absMag[i] = -4 + 12 * Math.pow(rnd(), 0.6);
    const [cr, cg, cb] = bvToRgb(-0.2 + 1.8 * rnd());
    colors[i * 3] = cr * cr;
    colors[i * 3 + 1] = cg * cg;
    colors[i * 3 + 2] = cb * cb;
  }
  return { positions, absMag, colors };
}
