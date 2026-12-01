import { BufferGeometry, Float32BufferAttribute, Group, LineSegments, ShaderMaterial, Vector3 } from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { ecefToGeodetic, geodeticToEcef, WGS84_A, WGS84_B } from '../../engine/frames';
import { smoothstep } from '../../engine/lod';
import type { EarthLines } from '../../data/earthData';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

const _p = new Vector3();
const _g = { lat: 0, lon: 0, height: 0 };

/**
 * Coastlines, country borders and state/province borders (Natural Earth),
 * drawn over everything else in Earth-fixed metres. Lines behind the planet
 * are culled per vertex against the ellipsoid horizon; each kind fades with
 * altitude (countries from orbit, provinces closer in, none near the ground
 * where the 3D tiles show the real thing).
 */
export class EarthOverlayLayer extends Layer {
  readonly name = 'earth-overlay';
  readonly unitMeters = 1;
  private readonly root = new Group();
  private lines: LineSegments | null = null;
  /** Street View panoramas (absolute ECEF children), drawn before the borders. */
  readonly panoRoot = new Group();
  private readonly material: ShaderMaterial;
  /** User toggle (layer menu). */
  showBorders = true;

  constructor() {
    super();
    this.scene.add(this.root);
    this.root.add(this.panoRoot);
    this.material = new ShaderMaterial({
      uniforms: {
        uCamEcef: { value: new Vector3() },
        uOpacity: { value: new Vector3(0.5, 0.8, 0.4) },
        uInvAxes2: { value: new Vector3(1 / WGS84_A ** 2, 1 / WGS84_A ** 2, 1 / WGS84_B ** 2) },
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute float aType;
        uniform vec3 uCamEcef;
        uniform vec3 uOpacity;
        uniform vec3 uInvAxes2;
        varying float vAlpha;
        varying float vType;
        void main() {
          vec3 n = normalize(position * uInvAxes2);           // geodetic normal
          vec3 toCam = normalize(uCamEcef - position);
          float vis = smoothstep(-0.005, 0.03, dot(n, toCam));  // fade at the horizon
          float op = aType < 0.5 ? uOpacity.x : (aType < 1.5 ? uOpacity.y : uOpacity.z);
          vAlpha = vis * op;
          vType = aType;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        varying float vAlpha;
        varying float vType;
        void main() {
          ${LOGDEPTH_FRAG}
          if (vAlpha < 0.004) discard;
          // Soft, slightly muted tones (pure white lines read as harsh over imagery).
          vec3 c = vType < 0.5 ? vec3(0.55, 0.78, 0.92) : (vType < 1.5 ? vec3(0.93, 0.9, 0.84) : vec3(0.8, 0.84, 0.92));
          gl_FragColor = vec4(c, vAlpha);
        }
      `,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
  }

  get hasLines(): boolean {
    return this.lines !== null;
  }

  /** Builds line segments in ECEF metres (on the ellipsoid). */
  setLines(data: EarthLines): void {
    let segs = 0;
    for (let l = 0; l < data.counts.length; l++) segs += Math.max(0, data.counts[l] - 1);
    const pos = new Float32Array(segs * 6);
    const type = new Float32Array(segs * 2);
    let p = 0;
    let o = 0;
    let s = 0;
    for (let l = 0; l < data.counts.length; l++) {
      const n = data.counts[l];
      const t = data.types[l];
      for (let i = 0; i < n; i++) {
        geodeticToEcef(data.lonLat[(p + i) * 2 + 1], data.lonLat[(p + i) * 2], 0, _p);
        if (i > 0) {
          pos[o + 3] = _p.x;
          pos[o + 4] = _p.y;
          pos[o + 5] = _p.z;
          type[s * 2] = type[s * 2 + 1] = t;
          o += 6;
          s++;
        }
        if (i < n - 1) {
          pos[o] = _p.x;
          pos[o + 1] = _p.y;
          pos[o + 2] = _p.z;
        }
      }
      p += n;
    }
    const geom = new BufferGeometry();
    geom.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geom.setAttribute('aType', new Float32BufferAttribute(type, 1));
    if (this.lines) {
      this.root.remove(this.lines);
      this.lines.geometry.dispose();
    }
    this.lines = new LineSegments(geom, this.material);
    this.lines.frustumCulled = false;
    this.root.add(this.lines);
  }

  update(ctx: FrameContext): void {
    const cam = ctx.camera;
    ecefToGeodetic(cam.ecef, _g);
    const alt = _g.height;
    // Countries and coasts from orbit down to ~15 km; provinces between ~20 km and ~5,000 km.
    const low = smoothstep(9_000, 30_000, alt);
    const far = 1 - smoothstep(60_000_000, 200_000_000, alt);
    // From orbit the lines crowd a small disc: fade them as the globe shrinks
    // on screen. GL lines are one render pixel wide, so when the render is
    // upscaled to the screen (phones) they look thicker: compensate.
    const discPx = (Math.atan(WGS84_A / Math.max(alt + WGS84_A, 1)) * ctx.pixelsPerRadian) / ctx.pixelRatio;
    const crowd = 0.45 + 0.55 * smoothstep(150, 700, discPx);
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const thick = Math.sqrt(Math.min(1, Math.max(0.3, ctx.pixelRatio / dpr)));
    const k = low * far * crowd * thick;
    const coast = 0.42 * k;
    const country = 0.6 * k;
    const state =
      0.35 * smoothstep(12_000, 40_000, alt) * (1 - smoothstep(3_000_000, 7_000_000, alt)) * thick;
    const borders = this.showBorders && this.lines !== null && coast + country + state > 0.004;
    const pano = this.panoRoot.children.some((c) => c.visible);
    this.active = borders || pano;
    if (!this.active) return;
    if (this.lines) this.lines.visible = borders;
    const u = this.material.uniforms;
    u.uOpacity.value.set(coast, country, state);
    u.uCamEcef.value.copy(cam.ecef);
    this.root.position.copy(cam.ecef).negate();
    this.root.updateMatrixWorld(true);
    // Near plane from the height above the ground when a panorama is up (it sits ~900 m out).
    const near = pano ? 0.5 : Math.max(1, alt * 0.05);
    this.syncCamera(ctx, cam.quatEcef, near, Math.max(alt * 4, 2e7));
  }
}
