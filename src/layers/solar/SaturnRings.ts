import { DoubleSide, Mesh, RingGeometry, ShaderMaterial, Vector3, type Texture } from 'three';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { SHADOW_GLSL, shadowUniforms } from '../../engine/shadows';
import { SATURN_RING_GLSL, SATURN_RING_INNER_KM, SATURN_RING_OUTER_KM } from './ringProfile';

/**
 * Saturn's rings in Saturn's equatorial plane (km). Opacity follows the real
 * radial structure; lit side vs. unlit side brightness differs; Saturn's
 * shadow falls across the rings.
 */
export class SaturnRings {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;

  constructor(planetRadiusKm: number, polarRadiusKm: number, map: Texture | null = null) {
    this.material = new ShaderMaterial({
      uniforms: {
        uSunDirBody: { value: new Vector3(1, 0, 0) },
        uCamBody: { value: new Vector3(0, 0, 1) },
        uPlanetRadius: { value: planetRadiusKm },
        uPolarScale: { value: planetRadiusKm / polarRadiusKm },
        uOpacity: { value: 1 },
        uMap: { value: map },
        uHasMap: { value: map ? 1 : 0 },
        ...shadowUniforms(),
      },
      vertexShader: /* glsl */ `
        ${LOGDEPTH_VERT_PARS}
        varying vec3 vLocal;
        void main() {
          vLocal = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${LOGDEPTH_VERT}
        }
      `,
      fragmentShader: /* glsl */ `
        ${LOGDEPTH_FRAG_PARS}
        ${SATURN_RING_GLSL}
        ${SHADOW_GLSL}
        uniform vec3 uSunDirBody;
        uniform vec3 uCamBody;
        uniform float uPlanetRadius;
        uniform float uPolarScale;
        uniform float uOpacity;
        uniform sampler2D uMap;
        uniform float uHasMap;
        varying vec3 vLocal;
        void main() {
          ${LOGDEPTH_FRAG}
          float r = length(vLocal.xy);
          float alpha = saturnRingOpacity(r);
          vec3 col = saturnRingColor(r);
          if (uHasMap > 0.5) {
            vec4 t = texture2D(uMap, vec2((r - ${SATURN_RING_INNER_KM.toFixed(1)}) / ${(SATURN_RING_OUTER_KM - SATURN_RING_INNER_KM).toFixed(1)}, 0.5));
            col = t.rgb;
            alpha = t.a;
          }
          if (alpha < 0.004) discard;
          vec3 l = normalize(uSunDirBody);
          // Planet shadow: ray from ring point toward the Sun vs. Saturn (z scaled to a sphere)
          vec3 o = vLocal * vec3(1.0, 1.0, uPolarScale);
          vec3 d = normalize(l * vec3(1.0, 1.0, uPolarScale));
          float b = dot(o, d);
          float c = dot(o, o) - uPlanetRadius * uPlanetRadius;
          float shadow = (b < 0.0 && b * b - c > 0.0) ? 0.04 : 1.0;
          if (uShadowCount > 0) shadow *= sunVisible(vLocal);
          // Lit face vs. back-lit face (light diffuses through the ring)
          bool sameSide = sign(l.z) == sign(uCamBody.z - vLocal.z);
          float sunElev = abs(l.z);
          float bright = sameSide ? (0.35 + 0.9 * sunElev) : 0.25 * (1.0 - alpha);
          gl_FragColor = vec4(col * bright * shadow * 1.4 * alpha * uOpacity, alpha * uOpacity);
        }
      `,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
    });
    const geom = new RingGeometry(SATURN_RING_INNER_KM, SATURN_RING_OUTER_KM, 256, 8);
    this.mesh = new Mesh(geom, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  update(sunDirBody: Vector3, camBodyKm: Vector3, opacity: number): void {
    const u = this.material.uniforms;
    u.uSunDirBody.value.copy(sunDirBody);
    u.uCamBody.value.copy(camBodyKm);
    u.uOpacity.value = opacity;
    this.mesh.visible = opacity > 0.002;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
