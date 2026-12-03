import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  LineSegments,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { SUN_GALACTIC_LY } from '../../engine/frames';
import { smoothstep } from '../../engine/lod';
import { METERS_PER_LY } from '../../engine/units';
import { boundarySegments, figureSegments, type ConstellationData } from '../../data/constellations';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

const _offset = new Vector3();

function lineMaterial(color: string, moving: boolean): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uColor: { value: new Color(color) },
      uAlpha: { value: 0 },
      uYears: { value: 0 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      ${moving ? 'attribute vec3 aVel;' : ''}
      uniform float uYears;
      void main() {
        vec3 p = position${moving ? ' + aVel * uYears' : ''};
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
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

/**
 * Constellation stick figures and IAU boundaries (galactic frame, ly).
 *
 * Figures are drawn between the catalogue stars in 3D, each end moving with
 * its star's space velocity (the same `position + velocity × years` as the
 * star field), so over millennia the shapes distort as the real stars drift,
 * and from far away they show their true depth. Boundaries are directions on
 * the sky (J2000), drawn around the camera; they only mean something from
 * near the Sun, so they fade out over the first few hundred light-years.
 */
export class ConstellationsLayer extends Layer {
  readonly name = 'constellations';
  readonly unitMeters = METERS_PER_LY;
  private figures: LineSegments | null = null;
  private bounds: LineSegments | null = null;
  private readonly figureMat = lineMaterial('#5d8fd8', true);
  private readonly boundMat = lineMaterial('#b08a52', false);
  /** User toggles (layer menu). */
  showLines = false;
  showBoundaries = false;
  /** Visibility of the star field this frame (set by the engine from the stars layer). */
  starFade = 1;
  /** 0..1: how much the sky-from-Earth overlays (boundaries, names) apply at the camera's distance from the Sun. */
  boundaryFade = 1;

  setEpoch(years: number): void {
    this.figureMat.uniforms.uYears.value = years;
  }

  setData(
    data: ConstellationData,
    stars: { positions: Float32Array; velocities?: Float32Array; count: number } | null,
  ): void {
    this.clear();
    if (stars) {
      const seg = figureSegments(data.constellations, stars.count);
      const pos = new Float32Array(seg.length * 3);
      const vel = new Float32Array(seg.length * 3);
      for (let k = 0; k < seg.length; k++) {
        const i = seg[k];
        for (let c = 0; c < 3; c++) {
          pos[k * 3 + c] = stars.positions[i * 3 + c];
          vel[k * 3 + c] = stars.velocities ? stars.velocities[i * 3 + c] : 0;
        }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('aVel', new BufferAttribute(vel, 3));
      this.figures = new LineSegments(g, this.figureMat);
      this.figures.frustumCulled = false;
      this.scene.add(this.figures);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(boundarySegments(data.boundaries), 3));
    this.bounds = new LineSegments(g, this.boundMat);
    this.bounds.frustumCulled = false;
    this.scene.add(this.bounds);
  }

  private clear(): void {
    for (const l of [this.figures, this.bounds]) {
      if (!l) continue;
      this.scene.remove(l);
      l.geometry.dispose();
    }
    this.figures = this.bounds = null;
  }

  update(ctx: FrameContext): void {
    _offset.copy(SUN_GALACTIC_LY).sub(ctx.camera.galactic);
    const dSun = _offset.length();
    // One-pixel lines look fainter on dense phone screens.
    const sky = (1 - ctx.skyBrightness) * this.starFade * (ctx.pixelRatio > 1.5 ? 1.3 : 1);
    this.boundaryFade = 1 - smoothstep(30, 400, dSun);
    // Far from the Sun the figures show their true 3D depth: kept, a little dimmer.
    const lineA = this.showLines && this.figures ? 0.55 * sky * (0.5 + 0.5 * this.boundaryFade) : 0;
    const boundA = this.showBoundaries && this.bounds ? 0.4 * sky * this.boundaryFade : 0;
    this.active = ctx.skyVisible && (lineA > 0.004 || boundA > 0.004);
    if (!this.active) return;
    if (this.figures) {
      this.figures.visible = lineA > 0.004;
      this.figures.position.copy(_offset);
      this.figureMat.uniforms.uAlpha.value = lineA;
    }
    if (this.bounds) {
      this.bounds.visible = boundA > 0.004;
      this.bounds.position.set(0, 0, 0);
      this.boundMat.uniforms.uAlpha.value = boundA;
    }
    this.syncCamera(ctx, ctx.camera.quatGal, 1e-3, 1e6);
  }
}
