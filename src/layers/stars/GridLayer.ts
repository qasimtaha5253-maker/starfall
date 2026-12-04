import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  LineSegments,
  ShaderMaterial,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { GRID_COLORS, GRID_IDS, gridSegments, type GridId } from '../../data/grids';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

function gridMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uAlpha: { value: 0 } },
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
    depthTest: false,
    transparent: true,
  });
}

interface Grid {
  minor: LineSegments;
  major: LineSegments;
  minorMat: ShaderMaterial;
  majorMat: ShaderMaterial;
  /** Current fade (0..1), eased toward the toggle. */
  fade: number;
}

/** Minor lines and the grid's own equator, relative to how bright the constellation lines are. */
const MINOR_ALPHA = 0.17;
const MAJOR_ALPHA = 0.42;

/**
 * Equatorial, ecliptic and galactic coordinate grids: directions on the sky
 * (J2000), drawn around the camera on a unit sphere in the ecliptic frame.
 * Subtle lines with a brighter equator for each; labels go through the
 * label overlay (see Engine). Drawn early, so planets and Earth cover them.
 */
export class GridLayer extends Layer {
  readonly name = 'grids';
  readonly unitMeters = 1;
  /** User toggles (layer menu). */
  readonly show: Record<GridId, boolean> = { equatorial: false, ecliptic: false, galactic: false };
  private readonly grids = {} as Record<GridId, Grid>;

  constructor() {
    super();
    for (const id of GRID_IDS) {
      const seg = gridSegments(id);
      const minorMat = gridMaterial(GRID_COLORS[id]);
      const majorMat = gridMaterial(GRID_COLORS[id]);
      const line = (pts: Float32Array, mat: ShaderMaterial) => {
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(pts, 3));
        const l = new LineSegments(g, mat);
        l.frustumCulled = false;
        l.visible = false;
        this.scene.add(l);
        return l;
      };
      this.grids[id] = {
        minor: line(seg.minor, minorMat),
        major: line(seg.major, majorMat),
        minorMat,
        majorMat,
        fade: 0,
      };
    }
  }

  /** How visible a grid is this frame (0..1), for its labels. */
  visibility(id: GridId): number {
    return this.grids[id].fade * this.sky;
  }

  private sky = 0;

  update(ctx: FrameContext): void {
    // One-pixel lines look fainter on dense phone screens.
    this.sky = (1 - ctx.skyBrightness) * (ctx.pixelRatio > 1.5 ? 1.3 : 1);
    const k = 1 - Math.exp(-ctx.dt * 6);
    let any = false;
    for (const id of GRID_IDS) {
      const g = this.grids[id];
      g.fade += ((this.show[id] ? 1 : 0) - g.fade) * k;
      if (Math.abs(g.fade - (this.show[id] ? 1 : 0)) < 0.002) g.fade = this.show[id] ? 1 : 0;
      const a = g.fade * this.sky;
      const on = ctx.skyVisible && a > 0.004;
      g.minor.visible = g.major.visible = on;
      g.minorMat.uniforms.uAlpha.value = MINOR_ALPHA * a;
      g.majorMat.uniforms.uAlpha.value = MAJOR_ALPHA * a;
      any ||= on;
    }
    this.active = any;
    if (!any) return;
    this.syncCamera(ctx, ctx.camera.quatEcl, 1e-3, 10);
  }
}
