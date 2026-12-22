import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Points,
  ShaderMaterial,
  Vector2,
} from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  SPRITE_SHAPE_GLSL,
} from './glsl';
import { GLARE_FRAG_GLSL, GLARE_VERT_GLSL } from './glare';

/**
 * A small, CPU-driven set of additive point sprites (planet impostors, labels'
 * anchors…). Each point has a camera-relative position, a pixel size, an RGB
 * colour (HDR allowed) and an alpha, all written per frame.
 */
export class PointSprites {
  readonly points: Points;
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  readonly sizes: Float32Array;
  readonly alphas: Float32Array;
  /** Glow and spikes per point: radius (CSS px, 0 = none), strength, radius of the disc they surround. */
  readonly glares: Float32Array;
  private readonly geometry: BufferGeometry;
  readonly material: ShaderMaterial;

  constructor(readonly count: number) {
    this.positions = new Float32Array(count * 3);
    this.colors = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.alphas = new Float32Array(count);
    this.glares = new Float32Array(count * 3);
    const g = new BufferGeometry();
    const attr = (a: Float32Array, n: number) => new BufferAttribute(a, n).setUsage(DynamicDrawUsage);
    g.setAttribute('position', attr(this.positions, 3));
    g.setAttribute('aColor', attr(this.colors, 3));
    g.setAttribute('aSize', attr(this.sizes, 1));
    g.setAttribute('aAlpha', attr(this.alphas, 1));
    g.setAttribute('aGlare', attr(this.glares, 3));
    this.geometry = g;
    this.material = new ShaderMaterial({
      uniforms: { uPixelRatio: { value: 1 }, uHalfSize: { value: new Vector2(1, 1) } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        ${GLARE_VERT_GLSL}
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aGlare;
        uniform float uPixelRatio;
        uniform vec2 uHalfSize;
        varying vec3 vColor;
        varying float vAlpha;
        varying vec4 vSize; // core radius, glare radius, sprite radius, disc radius (CSS px)
        varying float vGlare;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          vColor = aColor;
          vAlpha = aAlpha;
          ${LOGDEPTH_VERT}
          float glare = aGlare.x;
          if (glare > 0.0) glare *= glareEdge(gl_Position, glare, uHalfSize);
          vSize = vec4(aSize * 0.5, glare, max(aSize * 0.5, glare), aGlare.z);
          vGlare = aGlare.y;
          gl_PointSize = max(aAlpha, glare * vGlare) > 0.0 ? vSize.z * 2.0 * uPixelRatio : 0.0;
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${SPRITE_SHAPE_GLSL}
        ${GLARE_FRAG_GLSL}
        varying vec3 vColor;
        varying float vAlpha;
        varying vec4 vSize;
        varying float vGlare;
        void main() {
          ${LOGDEPTH_FRAG}
          vec2 p = (gl_PointCoord * 2.0 - 1.0) * vSize.z;
          float f = spriteFalloff(p / vSize.x * 0.5 + 0.5) * vAlpha;
          if (vSize.y > 1.0) f += glareShape(p, vSize.w, vSize.y) * vGlare;
          if (f < 0.002) discard;
          gl_FragColor = vec4(vColor * f, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      transparent: true,
    });
    this.points = new Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  set(
    i: number,
    x: number,
    y: number,
    z: number,
    r: number,
    g: number,
    b: number,
    size: number,
    alpha: number,
  ) {
    this.positions[i * 3] = x;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = z;
    this.colors[i * 3] = r;
    this.colors[i * 3 + 1] = g;
    this.colors[i * 3 + 2] = b;
    this.sizes[i] = size;
    this.alphas[i] = alpha;
  }

  /** Glow and diffraction spikes for point `i` (see `glares`). */
  setGlare(i: number, radius: number, strength: number, disc: number): void {
    this.glares[i * 3] = radius;
    this.glares[i * 3 + 1] = strength;
    this.glares[i * 3 + 2] = Math.max(disc, 1);
  }

  /** @param halfSize half the view in CSS px (only needed with glares) */
  commit(pixelRatio: number, halfSize?: { x: number; y: number }): void {
    this.material.uniforms.uPixelRatio.value = pixelRatio;
    if (halfSize) this.material.uniforms.uHalfSize.value.copy(halfSize);
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha', 'aGlare']) {
      (this.geometry.getAttribute(name) as BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
