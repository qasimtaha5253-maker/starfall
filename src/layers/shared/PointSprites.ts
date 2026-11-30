import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Points,
  ShaderMaterial,
} from 'three';
import {
  LOGDEPTH_FRAG,
  LOGDEPTH_FRAG_PARS,
  LOGDEPTH_VERT,
  LOGDEPTH_VERT_PARS,
  SPRITE_SHAPE_GLSL,
} from './glsl';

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
  private readonly geometry: BufferGeometry;
  readonly material: ShaderMaterial;

  constructor(readonly count: number) {
    this.positions = new Float32Array(count * 3);
    this.colors = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.alphas = new Float32Array(count);
    const g = new BufferGeometry();
    const attr = (a: Float32Array, n: number) => new BufferAttribute(a, n).setUsage(DynamicDrawUsage);
    g.setAttribute('position', attr(this.positions, 3));
    g.setAttribute('aColor', attr(this.colors, 3));
    g.setAttribute('aSize', attr(this.sizes, 1));
    g.setAttribute('aAlpha', attr(this.alphas, 1));
    this.geometry = g;
    this.material = new ShaderMaterial({
      uniforms: { uPixelRatio: { value: 1 } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aAlpha > 0.0 ? aSize * uPixelRatio : 0.0;
          vColor = aColor;
          vAlpha = aAlpha;
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${SPRITE_SHAPE_GLSL}
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          ${LOGDEPTH_FRAG}
          float f = spriteFalloff(gl_PointCoord);
          if (f * vAlpha < 0.002) discard;
          gl_FragColor = vec4(vColor * f * vAlpha, 1.0);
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

  commit(pixelRatio: number): void {
    this.material.uniforms.uPixelRatio.value = pixelRatio;
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) {
      (this.geometry.getAttribute(name) as BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
