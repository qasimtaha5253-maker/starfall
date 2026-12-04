import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  LineLoop,
  Matrix4,
  Mesh,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { smoothstep } from '../../engine/lod';
import { METERS_PER_AU } from '../../engine/units';
import {
  SUN_RADIUS_M,
  orbitPathSky,
  orbitPositionSky,
  planetColor,
  planetRadiusM,
  semiMajorAxisAU,
  skyBasisEcliptic,
  type ExoHost,
} from '../../data/exoplanets';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { blackbodyRgb, temperatureFromSpectralType } from '../closeup/starPhysics';

const _rel = new Vector3();
const _p = new Vector3();
const _w = new Vector3();
const _toStar = new Vector3();
const _cross = new Vector3();
const SPHERE = new SphereGeometry(1, 48, 24);

interface PlanetView {
  mesh: Mesh;
  orbit: LineLoop;
  /** Planet position relative to the camera (AU, ecliptic axes) this frame. */
  rel: Vector3;
  radiusAU: number;
  /** Hidden behind its star this frame. */
  hidden: boolean;
}

/**
 * The planetary system of one exoplanet host (AU, J2000 ecliptic axes,
 * camera-relative in float64): orbit ellipses and planets at their positions
 * for the Solar System clock, lit by their star. The star itself is drawn by
 * the close-up layer. The system fades in as the camera approaches it.
 */
export class ExoplanetLayer extends Layer {
  readonly name = 'exoplanets';
  readonly unitMeters = METERS_PER_AU;
  private readonly root = new Group();
  private readonly points: Points;
  private readonly pointAlpha = new Float32Array(16);
  private host: ExoHost | null = null;
  private views: PlanetView[] = [];
  private readonly hostHelio = new Vector3();
  private starRadiusAU = 0;
  private extentAU = 1;
  /** 0..1 visibility of the system this frame (for labels). */
  fade = 0;

  constructor() {
    super();
    this.scene.add(this.root);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(16 * 3), 3));
    g.setAttribute('aColor', new BufferAttribute(new Float32Array(16 * 3), 3));
    g.setAttribute('aAlpha', new BufferAttribute(this.pointAlpha, 1));
    this.points = new Points(
      g,
      new ShaderMaterial({
        uniforms: { uSize: { value: 5 } },
        vertexShader: /* glsl */ `
          ${LOGDEPTH_VERT_PARS}
          attribute vec3 aColor;
          attribute float aAlpha;
          uniform float uSize;
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vColor = aColor;
            vAlpha = aAlpha;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aAlpha > 0.01 ? uSize : 0.0;
            ${LOGDEPTH_VERT}
          }
        `,
        fragmentShader: /* glsl */ `
          ${LOGDEPTH_FRAG_PARS}
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            ${LOGDEPTH_FRAG}
            float r = length(gl_PointCoord - 0.5) * 2.0;
            if (r > 1.0) discard;
            gl_FragColor = vec4(vColor * vAlpha * (1.0 - r * r), 1.0);
          }
        `,
        blending: AdditiveBlending,
        depthWrite: false,
        transparent: true,
      }),
    );
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  }

  /** The system shown (null: none); rebuilt only when the host changes. */
  setSystem(host: ExoHost | null): void {
    if (host === this.host) return;
    for (const v of this.views) {
      this.root.remove(v.mesh, v.orbit);
      v.orbit.geometry.dispose();
      (v.mesh.material as ShaderMaterial).dispose();
      (v.orbit.material as ShaderMaterial).dispose();
    }
    this.views = [];
    this.host = host;
    if (!host) return;
    const b = skyBasisEcliptic(host.ra, host.dec);
    this.root.matrixAutoUpdate = false;
    this.root.matrix.copy(new Matrix4().makeBasis(b.north, b.east, b.toSun));
    this.starRadiusAU = ((host.r ?? 1) * SUN_RADIUS_M) / METERS_PER_AU;
    this.extentAU = 0.05;
    const colors = this.points.geometry.getAttribute('aColor') as BufferAttribute;
    // Starlight colour: an M dwarf lights its planets red, an F star white.
    const [lr, lg, lb] = blackbodyRgb(host.t ?? temperatureFromSpectralType(host.s) ?? 5_000);
    const lmax = Math.max(lr, lg, lb, 1e-6);
    const light = new Color(lr / lmax, lg / lmax, lb / lmax).lerp(new Color(1, 1, 1), 0.35);
    host.p.slice(0, 16).forEach((p, k) => {
      const col = new Color(...planetColor(p));
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(orbitPathSky(p, host), 3));
      const orbit = new LineLoop(g, orbitMaterial(col));
      orbit.frustumCulled = false;
      const mesh = new Mesh(SPHERE, planetMaterial(col, light, (p.R ?? 1) > 6, k));
      mesh.frustumCulled = false;
      this.root.add(orbit, mesh);
      this.views.push({
        mesh,
        orbit,
        rel: new Vector3(),
        radiusAU: planetRadiusM(p) / METERS_PER_AU,
        hidden: false,
      });
      colors.setXYZ(k, col.r, col.g, col.b);
      this.extentAU = Math.max(this.extentAU, semiMajorAxisAU(p, host) ?? 0);
    });
    colors.needsUpdate = true;
  }

  get system(): ExoHost | null {
    return this.host;
  }

  /** Camera-relative planet positions (AU, ecliptic) and radii (AU) of the shown system, in planet order. */
  planetPositions(): readonly { rel: Vector3; hidden: boolean; radiusAU: number }[] {
    return this.views;
  }

  /** Heliocentric ecliptic position of the shown host (m); the engine sets it each frame. */
  setHostPosition(helioMeters: Vector3): void {
    this.hostHelio.copy(helioMeters);
  }

  /** Distance (AU) within which the system is drawn, for choosing the nearest one. */
  static reachAU(extentAU: number): number {
    return Math.max(extentAU, 0.05) * 400;
  }

  update(ctx: FrameContext): void {
    const host = this.host;
    if (!host || !this.views.length) {
      this.active = false;
      this.fade = 0;
      return;
    }
    _rel.copy(this.hostHelio).sub(ctx.camera.helio).divideScalar(METERS_PER_AU);
    const dist = _rel.length();
    this.fade = 1 - smoothstep(this.extentAU * 40, ExoplanetLayer.reachAU(this.extentAU), dist);
    this.active = this.fade > 0.01 && ctx.skyVisible;
    if (!this.active) return;
    this.root.matrix.setPosition(_rel);
    this.root.matrixWorldNeedsUpdate = true;
    const jd = ctx.time.tt + 2451545.0;
    const ppr = ctx.pixelsPerRadian;
    const pos = this.points.geometry.getAttribute('position') as BufferAttribute;
    const basis = this.root.matrix;
    host.p.slice(0, 16).forEach((p, k) => {
      const v = this.views[k];
      orbitPositionSky(p, host, jd, _p);
      v.mesh.position.copy(_p);
      v.mesh.scale.setScalar(v.radiusAU);
      v.mesh.updateMatrix();
      // World (camera-relative) position, for labels and the light direction.
      _w.copy(_p).applyMatrix4(basis);
      v.rel.copy(_w);
      const d = _w.length();
      // Behind the star's disc: farther than the star, and the line of sight passes within its radius.
      _toStar.copy(_rel).sub(_w);
      const perp = _cross.crossVectors(_rel, _w).length() / Math.max(d, 1e-30);
      v.hidden = d > _rel.length() && _rel.dot(_w) > 0 && perp < this.starRadiusAU;
      const mat = v.mesh.material as ShaderMaterial;
      mat.uniforms.uLight.value.copy(_toStar).normalize();
      mat.uniforms.uAlpha.value = this.fade;
      (v.orbit.material as ShaderMaterial).uniforms.uAlpha.value = 0.45 * this.fade;
      v.mesh.visible = !v.hidden;
      const rPx = (v.radiusAU / Math.max(d, 1e-30)) * ppr;
      pos.setXYZ(k, _p.x, _p.y, _p.z);
      this.pointAlpha[k] = v.hidden ? 0 : this.fade * (1 - smoothstep(1.5, 4, rPx));
    });
    for (let k = host.p.length; k < 16; k++) this.pointAlpha[k] = 0;
    this.points.matrix.copy(basis);
    this.points.matrixAutoUpdate = false;
    this.points.matrixWorldNeedsUpdate = true;
    pos.needsUpdate = true;
    (this.points.geometry.getAttribute('aAlpha') as BufferAttribute).needsUpdate = true;
    (this.points.material as ShaderMaterial).uniforms.uSize.value = 5 * ctx.pixelRatio;
    let near = Infinity;
    for (const v of this.views) near = Math.min(near, v.rel.length() - v.radiusAU);
    near = Math.max(near * 0.5, 1e-9);
    this.syncCamera(ctx, ctx.camera.quatEcl, near, dist + this.extentAU * 4 + 1);
  }
}

function orbitMaterial(color: Color): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: color.clone().multiplyScalar(0.9) }, uAlpha: { value: 0 } },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uColor;
      uniform float uAlpha;
      void main() {
        ${LOGDEPTH_FRAG}
        gl_FragColor = vec4(uColor * uAlpha, 1.0);
      }
    `,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
}

function planetMaterial(color: Color, light: Color, giant: boolean, seed: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: color },
      uLightColor: { value: light },
      uLight: { value: new Vector3(1, 0, 0) },
      uAlpha: { value: 1 },
      uGiant: { value: giant ? 1 : 0 },
      uSeed: { value: seed * 1.37 + 0.5 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec3 vNormal;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uColor;
      uniform vec3 uLightColor;
      uniform vec3 uLight;
      uniform float uAlpha;
      uniform float uGiant;
      uniform float uSeed;
      varying vec3 vNormal;
      varying vec3 vLocal;
      float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719)) + uSeed) * 43758.5453); }
      float noise(vec3 p) {
        vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        float n000 = hash(i), n100 = hash(i + vec3(1,0,0)), n010 = hash(i + vec3(0,1,0)), n110 = hash(i + vec3(1,1,0));
        float n001 = hash(i + vec3(0,0,1)), n101 = hash(i + vec3(1,0,1)), n011 = hash(i + vec3(0,1,1)), n111 = hash(i + vec3(1,1,1));
        return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
      }
      void main() {
        ${LOGDEPTH_FRAG}
        // Illustrative surface: cloud bands on giants, mottling on smaller worlds (no real maps exist).
        float v = uGiant > 0.5
          ? 0.82 + 0.18 * sin(vLocal.z * 14.0 + noise(vLocal * 3.0) * 2.5)
          : 0.78 + 0.32 * noise(vLocal * 4.0) + 0.12 * noise(vLocal * 11.0);
        float lit = max(dot(normalize(vNormal), uLight), 0.0);
        vec3 c = uColor * v * uLightColor * (0.02 + 0.6 * pow(lit, 0.8));
        gl_FragColor = vec4(c * uAlpha, 1.0);
      }
    `,
  });
}
