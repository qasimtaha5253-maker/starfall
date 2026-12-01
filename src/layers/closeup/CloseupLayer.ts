import { AdditiveBlending, Color, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { METERS_PER_KM } from '../../engine/units';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { blackbodyRgb } from './starPhysics';

/** The star being looked at closely. */
export interface StarFocus {
  id: string;
  /** Heliocentric ecliptic position (m). */
  position: (out: Vector3) => Vector3;
  /** Photospheric radius (m). */
  radius: number;
  /** Effective temperature (K). */
  teff: number;
}

const _rel = new Vector3();

/**
 * Close-up of a distant star: a glowing photosphere at its real (or
 * estimated) radius, coloured by temperature, with limb darkening, slow
 * granulation and a corona glow that blooms. Positions are camera-relative in
 * float64 (the star catalogue is float32 around the Sun, far too coarse here).
 */
export class CloseupLayer extends Layer {
  readonly name = 'closeup';
  readonly unitMeters = METERS_PER_KM;
  private readonly sphere: Mesh;
  private readonly corona: Mesh;
  private readonly surfaceMat: ShaderMaterial;
  private readonly coronaMat: ShaderMaterial;
  focus: StarFocus | null = null;
  /** Projected radius of the photosphere (device px), for hand-off decisions. */
  radiusPx = 0;
  private time = 0;

  constructor() {
    super();
    this.surfaceMat = new ShaderMaterial({
      uniforms: {
        uColor: { value: new Color(1, 1, 1) },
        uIntensity: { value: 6 },
        uTime: { value: 0 },
        uCellScale: { value: 6 },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec3 vN;
        varying vec3 vView;
        varying vec3 vLocal;
        void main() {
          vLocal = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        uniform vec3 uColor;
        uniform float uIntensity;
        uniform float uTime;
        uniform float uCellScale;
        varying vec3 vN;
        varying vec3 vView;
        varying vec3 vLocal;
        float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float n3(vec3 p) {
          vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
        }
        void main() {
          ${LOGDEPTH_FRAG}
          float mu = clamp(dot(normalize(vN), normalize(vView)), 0.0, 1.0);
          // Limb darkening (quadratic law), redder toward the limb.
          float limb = 1.0 - 0.6 * (1.0 - mu) - 0.15 * (1.0 - mu) * (1.0 - mu);
          vec3 p = normalize(vLocal) * uCellScale;
          float g = n3(p + uTime * 0.05) * 0.6 + n3(p * 2.3 - uTime * 0.08) * 0.4;
          float gran = 0.82 + 0.36 * g;
          vec3 col = uColor * mix(vec3(1.0, 0.55, 0.35), vec3(1.0), mu);
          gl_FragColor = vec4(col * uIntensity * limb * gran, 1.0);
        }
      `,
    });
    this.sphere = new Mesh(new SphereGeometry(1, 96, 48), this.surfaceMat);
    this.sphere.frustumCulled = false;

    this.coronaMat = new ShaderMaterial({
      uniforms: { uColor: { value: new Color(1, 1, 1) }, uOpacity: { value: 1 } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          ${LOGDEPTH_FRAG}
          float r = length(vUv) * 8.0;       // in stellar radii (quad spans ±8 R)
          if (r < 0.98) discard;
          float glow = 0.9 * exp(-(r - 1.0) * 1.6) + 0.12 * exp(-(r - 1.0) * 0.35);
          glow *= 1.0 - smoothstep(3.5, 7.8, r); // reaches zero before the quad's edge
          gl_FragColor = vec4(uColor * glow * uOpacity, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    this.corona = new Mesh(new PlaneGeometry(2, 2), this.coronaMat);
    this.corona.frustumCulled = false;
    this.corona.renderOrder = 2;
    this.scene.add(this.sphere, this.corona);
  }

  setFocus(f: StarFocus | null): void {
    if (f && (!this.focus || this.focus.id !== f.id)) {
      const [r, g, b] = blackbodyRgb(f.teff);
      this.surfaceMat.uniforms.uColor.value.setRGB(r, g, b);
      this.coronaMat.uniforms.uColor.value.setRGB(r, g, b);
      // Giants have far fewer, larger convection cells.
      this.surfaceMat.uniforms.uCellScale.value = f.radius > 2e10 ? 3 : 7;
    }
    this.focus = f;
  }

  update(ctx: FrameContext): void {
    const f = this.focus;
    this.active = false;
    this.radiusPx = 0;
    if (!f) return;
    // Camera → star, float64 metres → km.
    f.position(_rel)
      .sub(ctx.camera.helio)
      .multiplyScalar(1 / METERS_PER_KM);
    const dist = _rel.length();
    const rKm = f.radius / METERS_PER_KM;
    this.radiusPx = Math.atan(rKm / Math.max(dist, 1e-9)) * ctx.pixelsPerRadian;
    // Only worth drawing once the disc is resolved (the catalogue point covers it before).
    if (this.radiusPx < 0.6 || dist < rKm) return;
    this.active = true;
    this.time += ctx.dt;
    const show = Math.min(1, (this.radiusPx - 0.6) / 2);
    this.sphere.position.copy(_rel);
    this.sphere.scale.setScalar(rKm);
    this.surfaceMat.uniforms.uTime.value = this.time;
    this.surfaceMat.uniforms.uIntensity.value = 6 * show;
    this.corona.position.copy(_rel);
    this.corona.scale.setScalar(rKm * 8);
    this.corona.quaternion.copy(ctx.camera.quatEcl);
    this.coronaMat.uniforms.uOpacity.value = show;
    const near = Math.max((dist - rKm * 8) * 0.5, dist * 1e-6, 1e-3);
    this.syncCamera(ctx, ctx.camera.quatEcl, near, dist + rKm * 10);
  }
}
