import {
  AdditiveBlending,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { EQJ_TO_GAL, SUN_GALACTIC_LY, raDecDistToGalactic, raDecToEquatorial } from '../../engine/frames';
import { logFadeIn, smoothstep } from '../../engine/lod';
import { apparentMagnitude, pointSpriteForMagnitude } from '../../engine/photometry';
import { METERS_PER_MLY } from '../../engine/units';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { PointSprites } from '../shared/PointSprites';
import { generateGalaxyParticles } from '../closeup/galaxyParticles';
import {
  BufferAttribute,
  BufferGeometry as ParticleGeometry,
  Points,
  ShaderMaterial as ParticleMaterial,
} from 'three';

/** Close-up particle galaxy: size-attenuated additive points, sub-pixel points fade by flux. */
function particleMaterial(): ParticleMaterial {
  return new ParticleMaterial({
    uniforms: {
      uScale: { value: 1 },
      uPpr: { value: 1000 },
      uPixelRatio: { value: 1 },
      uAlpha: { value: 0 },
      uBright: { value: 0.35 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      attribute vec3 aColor;
      attribute float aSize;
      uniform float uScale;
      uniform float uPpr;
      uniform float uPixelRatio;
      uniform float uAlpha;
      uniform float uBright;
      varying vec3 vColor;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float px = 2.0 * aSize * uScale / max(-mv.z, 1e-12) * uPpr;
        float s = clamp(px, 0.0, 7.0);
        vA = uAlpha * (s < 1.0 ? s * s : 1.0);
        gl_PointSize = vA > 0.001 ? max(s, 1.0) * uPixelRatio : 0.0;
        vColor = aColor * uBright;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      varying vec3 vColor;
      varying float vA;
      void main() {
        ${LOGDEPTH_FRAG}
        vec2 d = gl_PointCoord - 0.5;
        float f = exp(-dot(d, d) * 14.0);
        if (f * vA < 0.003) discard;
        gl_FragColor = vec4(vColor * f * vA, 1.0);
      }
    `,
    blending: AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    transparent: true,
  });
}

/** A galaxy from public/data/galaxies.json. */
export interface GalaxyRecord {
  name: string;
  ra: number;
  dec: number;
  distMly: number;
  type: string;
  diamKly: number;
  pa: number;
  ba: number;
  mv: number;
  wiki: string;
  group: string;
  aliases: string[];
  /** Galactocentric position in Mly (filled on load). */
  position?: Vector3;
  /** Disc orientation (galactic axes). */
  quaternion?: Quaternion;
  /** True for the Milky Way itself. */
  self?: boolean;
}

/** Morphology → shader type code. 0 spiral, 1 barred spiral, 2 elliptical/lenticular, 3 irregular, 4 dwarf spheroidal. */
export function morphologyCode(type: string): number {
  if (type === 'dSph' || type === 'dE') return 4;
  if (type === 'E' || type === 'S0') return 2;
  if (type === 'Irr' || type === 'SBm') return 3;
  if (type.startsWith('SB')) return 1;
  return 0;
}

/** Bulge size by Hubble stage (Sa big … Sd small). */
function bulgeSize(type: string): number {
  const stage = type.replace(/^SB?/, '').charAt(0);
  if (stage === 'a') return 0.16;
  if (stage === 'b') return 0.11;
  if (stage === 'c') return 0.07;
  return 0.05;
}

/**
 * Disc orientation from position angle (deg, N→E) and axis ratio b/a, as a
 * rotation from the disc frame (x = major axis, z = disc normal) to galactic axes.
 */
export function discOrientation(raDeg: number, decDeg: number, paDeg: number, ba: number): Quaternion {
  const los = raDecToEquatorial(raDeg, decDeg, 1);
  const east = new Vector3(0, 0, 1).cross(los).normalize();
  if (east.lengthSq() < 1e-9) east.set(0, 1, 0);
  const north = los.clone().cross(east).normalize();
  const pa = (paDeg * Math.PI) / 180;
  const major = north.clone().multiplyScalar(Math.cos(pa)).addScaledVector(east, Math.sin(pa));
  const minor = los.clone().cross(major).normalize();
  const q0 = 0.2;
  const q = Math.max(ba, q0 + 1e-3);
  const inc = Math.acos(Math.min(1, Math.sqrt((q * q - q0 * q0) / (1 - q0 * q0))));
  const normal = los
    .clone()
    .negate()
    .multiplyScalar(Math.cos(inc))
    .addScaledVector(minor, Math.sin(inc))
    .normalize();
  const x = major.applyMatrix3(EQJ_TO_GAL).normalize();
  const z = normal.applyMatrix3(EQJ_TO_GAL).normalize();
  const y = z.clone().cross(x).normalize();
  x.copy(y).cross(z).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

export const MILKY_WAY_RECORD: GalaxyRecord = {
  name: 'Milky Way',
  ra: 0,
  dec: 0,
  distMly: 0,
  type: 'SBbc',
  diamKly: 105,
  pa: 0,
  ba: 1,
  mv: -20.9,
  wiki: 'Milky_Way',
  group: 'Local Group',
  aliases: ['Galaxy', 'Our Galaxy'],
  self: true,
};

const _m = new Matrix4();
const _p = new Vector3();
/** The Sun, galactocentric, Mly. */
const SUN_MLY = SUN_GALACTIC_LY.clone().multiplyScalar(1e-6);
const _s = new Vector3();

/**
 * Extragalactic layer: galactocentric galactic frame, mega-light-years.
 * Galaxies are oriented 3D impostors (procedural morphology from catalogue
 * type, size, PA and axis ratio) that fade to point sprites when small.
 */
export class ExtragalacticLayer extends Layer {
  readonly name = 'extragalactic';
  readonly unitMeters = METERS_PER_MLY;
  galaxies: GalaxyRecord[] = [];
  private mesh: InstancedMesh | null = null;
  private sprites: PointSprites | null = null;
  private readonly material: ShaderMaterial;
  /** Per-galaxy angular radius in px (for labels). */
  radiusPx: Float32Array = new Float32Array(0);
  apparentMag: Float32Array = new Float32Array(0);
  /** Visibility of the Milky Way impostor (far views). */
  milkyWayImpostor = 0;
  /** Galaxy shown as a particle close-up (−1 = none) and its 0..1 weight. */
  /** 1 nearby, → 0 as the camera leaves for the cosmic web (≈ 250 Mly – 1.5 Gly from the Sun). */
  farFade = 1;
  closeupIndex = -1;
  closeupWeight = 0;
  private closeup: Points | null = null;
  private readonly closeupMat = particleMaterial();

  constructor() {
    super();
    this.material = new ShaderMaterial({
      uniforms: { uIntensity: { value: 0.55 } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute vec4 aParams;   // type, b/a, seed, bulge size
        attribute vec2 aFade;     // alpha, surface brightness
        varying vec2 vLocal;
        varying vec4 vParams;
        varying float vAlpha;
        void main() {
          vLocal = position.xy * 2.0;
          vParams = aParams;
          vAlpha = aFade.x * aFade.y;
          vec4 mvPos;
          bool billboard = aParams.x > 3.5 || (aParams.x > 1.5 && aParams.x < 2.5);
          if (billboard) {
            // Ellipticals & spheroidals: camera-facing billboards with their axis ratio.
            vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            float size = length(instanceMatrix[0].xyz);
            mvPos = c + vec4(position.x * size, position.y * size * max(aParams.y, 0.3), 0.0, 0.0);
          } else {
            mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          }
          gl_Position = projectionMatrix * mvPos;
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        uniform float uIntensity;
        varying vec2 vLocal;
        varying vec4 vParams;
        varying float vAlpha;
        float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + vParams.z * 31.7) * 43758.5453); }
        float n2(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
        }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * n2(p); p *= 2.1; a *= 0.5; } return s; }
        void main() {
          ${LOGDEPTH_FRAG}
          if (vAlpha < 0.001) discard;
          float r = length(vLocal);
          if (r > 1.0) discard;
          int type = int(vParams.x + 0.5);
          vec3 col = vec3(0.0);
          float edge = smoothstep(1.0, 0.75, r);
          if (type <= 1) {
            float rb = vParams.w;
            float theta = atan(vLocal.y, vLocal.x);
            float bar = 0.0;
            if (type == 1) bar = exp(-pow(vLocal.x / (rb * 2.6), 2.0) - pow(vLocal.y / (rb * 0.7), 2.0));
            float pitch = 0.32;
            float lr = log(max(r, 1e-3));
            float phase = 2.0 * (theta - lr / pitch) + fbm(vLocal * 4.0) * 1.6;
            float arms = pow(0.5 + 0.5 * cos(phase), 3.0) * smoothstep(rb * 0.8, rb * 2.5, r);
            float dust = pow(0.5 + 0.5 * cos(phase + 0.9), 6.0) * smoothstep(rb, rb * 3.0, r) * 0.6;
            float disc = exp(-r / 0.2);
            float bulge = exp(-pow(r / rb, 1.2) * 2.0);
            float knots = smoothstep(0.75, 0.95, fbm(vLocal * 14.0)) * arms;
            col = vec3(1.0, 0.83, 0.62) * (bulge * 2.2 + bar * 1.3)
                + vec3(0.95, 0.9, 0.85) * disc * 0.5
                + vec3(0.62, 0.76, 1.0) * arms * disc * 2.4
                + vec3(1.0, 0.45, 0.65) * knots * disc * 3.0;
            col *= 1.0 - dust * (1.0 - bulge);
          } else if (type == 2) {
            col = vec3(1.0, 0.86, 0.68) * exp(-pow(r / 0.22, 0.6) * 2.5) * 2.0;
          } else if (type == 3) {
            float n = fbm(vLocal * 3.0 + vParams.z * 10.0);
            float clumps = smoothstep(0.45, 0.85, fbm(vLocal * 9.0 + 3.0));
            col = (vec3(0.82, 0.86, 1.0) * n * 1.2 + vec3(1.0, 0.5, 0.7) * clumps * 0.9) * exp(-r * 2.2);
          } else {
            col = vec3(1.0, 0.9, 0.78) * exp(-r / 0.35 * 2.0) * 0.7;
          }
          gl_FragColor = vec4(col * edge * vAlpha * uIntensity, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });
  }

  setGalaxies(records: GalaxyRecord[]): void {
    const all = [MILKY_WAY_RECORD, ...records];
    for (const g of all) {
      if (g.self) {
        g.position = new Vector3(0, 0, 0);
        g.quaternion = new Quaternion();
      } else {
        g.position = raDecDistToGalactic(g.ra, g.dec, g.distMly * 1e6).divideScalar(1e6);
        g.quaternion = discOrientation(g.ra, g.dec, g.pa, g.ba);
      }
    }
    this.galaxies = all;
    const n = all.length;
    const geom = new PlaneGeometry(1, 1);
    const params = new Float32Array(n * 4);
    const fade = new Float32Array(n * 2);
    all.forEach((g, i) => {
      const code = morphologyCode(g.type);
      params.set([code, g.ba, (i * 0.618) % 1, bulgeSize(g.type)], i * 4);
      const sb = code === 4 ? 0.12 : code === 3 ? 0.7 : 1;
      fade.set([0, sb], i * 2);
    });
    geom.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
    geom.setAttribute('aFade', new InstancedBufferAttribute(fade, 2));
    if (this.mesh) this.scene.remove(this.mesh);
    this.mesh = new InstancedMesh(geom, this.material, n);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    if (this.sprites) this.scene.remove(this.sprites.points);
    this.sprites = new PointSprites(n);
    this.scene.add(this.sprites.points);
    this.radiusPx = new Float32Array(n);
    this.apparentMag = new Float32Array(n);
  }

  /** Appends a galaxy found by search; returns its index (indices of existing galaxies are kept). */
  addGalaxy(record: GalaxyRecord): number {
    this.setGalaxies([...this.galaxies.filter((g) => !g.self), record]);
    return this.galaxies.length - 1;
  }

  /** Builds (or drops) the particle model for the galaxy being approached. */
  private setCloseup(index: number, tier: string): void {
    if (index === this.closeupIndex) return;
    this.closeupIndex = index;
    if (this.closeup) {
      this.scene.remove(this.closeup);
      this.closeup.geometry.dispose();
      this.closeup = null;
    }
    if (index < 0) return;
    const g = this.galaxies[index];
    const count = tier === 'high' ? 60_000 : tier === 'medium' ? 35_000 : 16_000;
    const p = generateGalaxyParticles(g.type, count, index + 1);
    const geom = new ParticleGeometry();
    geom.setAttribute('position', new BufferAttribute(p.positions, 3));
    geom.setAttribute('aColor', new BufferAttribute(p.colors, 3));
    geom.setAttribute('aSize', new BufferAttribute(p.sizes, 1));
    this.closeup = new Points(geom, this.closeupMat);
    this.closeup.frustumCulled = false;
    this.closeup.renderOrder = 5;
    this.scene.add(this.closeup);
  }

  update(ctx: FrameContext): void {
    const cam = ctx.camera.extragalactic;
    // Named galaxies give way to the survey and cosmic web beyond a few hundred Mly.
    const fromSunMly = _p.copy(cam).sub(SUN_MLY).length();
    this.farFade = 1 - smoothstep(Math.log10(250), Math.log10(1_500), Math.log10(Math.max(fromSunMly, 1e-9)));
    const sky = (1 - ctx.skyBrightness) * this.farFade;
    this.active = this.mesh !== null && ctx.skyVisible && sky > 0.004;
    if (!this.active || !this.mesh || !this.sprites) return;
    const fade = this.mesh.geometry.getAttribute('aFade') as InstancedBufferAttribute;
    const dGcMly = cam.length();
    // The galaxy we are closest to (in units of its diameter) gets a particle close-up.
    let best = -1;
    let bestRatio = 3;
    for (let i = 0; i < this.galaxies.length; i++) {
      const g = this.galaxies[i];
      if (g.self) continue;
      const d = _p.copy(g.position!).sub(cam).length();
      // Only once we are visiting it (nearer to it than to home): Milky Way
      // satellites such as the Sagittarius Dwarf would otherwise get a close-up from Earth.
      if (d > dGcMly) continue;
      const ratio = d / (g.diamKly / 1000);
      if (ratio < bestRatio) {
        bestRatio = ratio;
        best = i;
      }
    }
    this.setCloseup(best, ctx.quality.tier);
    // Particles take over as the galaxy fills the view (the shorter screen side,
    // so portrait phones hand off at the same apparent size as desktops).
    if (best >= 0) {
      const halfView = Math.atan(Math.tan(((ctx.fovY / 2) * Math.PI) / 180) * Math.min(1, ctx.aspect));
      const angR = Math.atan(1 / (2 * Math.max(bestRatio, 1e-6)));
      this.closeupWeight = smoothstep(0.35, 0.9, Math.tan(angR) / Math.tan(halfView));
    } else this.closeupWeight = 0;
    for (let i = 0; i < this.galaxies.length; i++) {
      const g = this.galaxies[i];
      _p.copy(g.position!).sub(cam);
      const dist = Math.max(_p.length(), 1e-9);
      const diam = g.diamKly / 1000;
      const rPx = Math.atan(diam / 2 / dist) * ctx.pixelsPerRadian;
      this.radiusPx[i] = rPx;
      const mag = apparentMagnitude(g.mv, dist * METERS_PER_MLY);
      this.apparentMag[i] = mag;
      let impostor = smoothstep(1.5, 5, rPx) * smoothstep(diam * 0.25, diam * 0.9, dist);
      if (i === this.closeupIndex) {
        // Close up the particles take over; the impostor stays as diffuse light until we are inside.
        impostor =
          smoothstep(1.5, 5, rPx) *
          (1 - 0.6 * this.closeupWeight) *
          smoothstep(diam * 0.05, diam * 0.35, dist);
      }
      let point = 1 - smoothstep(3, 9, rPx);
      if (g.self) {
        // The Milky Way's own impostor only from far away (the particle model covers nearer views).
        const w = logFadeIn(dGcMly, 4, 8);
        impostor *= w;
        point *= w;
        this.milkyWayImpostor = w;
      }
      fade.setX(i, impostor * sky);
      _s.setScalar(diam);
      _m.compose(_p, g.quaternion!, _s);
      this.mesh.setMatrixAt(i, _m);
      // Galaxies use a deeper limit than stars so the Local Volume stays visible as dots.
      const sprite = pointSpriteForMagnitude(mag, 10.5, 2.0);
      const it = sprite.intensity;
      this.sprites.set(
        i,
        _p.x,
        _p.y,
        _p.z,
        0.85 * it,
        0.85 * it,
        it,
        sprite.size,
        sprite.alpha * point * sky,
      );
    }
    if (this.closeup && this.closeupIndex >= 0) {
      const g = this.galaxies[this.closeupIndex];
      this.closeup.position.copy(g.position!).sub(cam);
      this.closeup.quaternion.copy(g.quaternion!);
      const diam = g.diamKly / 1000;
      this.closeup.scale.setScalar(diam);
      const u = this.closeupMat.uniforms;
      u.uScale.value = diam;
      u.uPpr.value = ctx.pixelsPerRadian / ctx.pixelRatio;
      u.uPixelRatio.value = ctx.pixelRatio;
      u.uAlpha.value = this.closeupWeight * sky;
      this.closeup.visible = this.closeupWeight > 0.002;
    }
    fade.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.sprites.commit(ctx.pixelRatio);
    this.syncCamera(ctx, ctx.camera.quatGal, 1e-7, 1e4);
  }
}
