import { AdditiveBlending, Mesh, PlaneGeometry, ShaderMaterial } from 'three';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

/**
 * Camera-facing corona/glow billboard around the Sun. Radial falloff ~ r^-2.5
 * with faint streamers; complements bloom when the Sun is resolved.
 */
export class SunCorona {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;

  constructor() {
    this.material = new ShaderMaterial({
      uniforms: { uIntensity: { value: 1 }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          // Billboard: keep the quad facing the camera, centred on the object origin.
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float scale = length(modelMatrix[0].xyz);
          mv.xy += position.xy * scale;
          gl_Position = projectionMatrix * mv;
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        uniform float uIntensity;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          ${LOGDEPTH_FRAG}
          // Quad spans ±12 solar radii.
          float r = length(vUv) * 12.0;
          if (r < 0.98) discard;
          float a = atan(vUv.y, vUv.x);
          float streamers = 0.75 + 0.25 * sin(a * 7.0 + sin(a * 3.0) * 2.0) * sin(a * 11.0 + 1.3);
          float glow = pow(max(r, 1.0), -2.5) * streamers + pow(max(r, 1.0), -6.0) * 0.8;
          glow *= smoothstep(12.0, 6.0, r);
          gl_FragColor = vec4(vec3(1.0, 0.86, 0.68) * glow * uIntensity, 1.0);
        }
      `,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    this.mesh = new Mesh(new PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** @param radiusKm solar radius (the quad is scaled to ±12 R☉) */
  update(radiusKm: number, intensity: number): void {
    this.mesh.scale.setScalar(radiusKm * 12);
    this.material.uniforms.uIntensity.value = intensity;
    this.mesh.visible = intensity > 0.001;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
