import { Color, ShaderMaterial, Vector3, type Texture } from 'three';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';

export interface BodyMaterialOptions {
  color: string;
  map?: Texture | null;
  /** Emissive HDR multiplier (Sun). 0 = lit by the Sun. */
  emissive?: number;
  /** Procedural banding for gas giants when no texture is available. */
  bands?: number;
  /** Seed for procedural detail. */
  seed?: number;
}

/**
 * Lit body material: Lambert diffuse from the Sun's camera-relative position,
 * optional texture, optional procedural detail (used when real textures are
 * missing), limb darkening for emissive bodies.
 */
export function createBodyMaterial(opts: BodyMaterialOptions): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uSunPos: { value: new Vector3() },
      uColor: { value: new Color(opts.color) },
      uMap: { value: opts.map ?? null },
      uHasMap: { value: opts.map ? 1 : 0 },
      uEmissive: { value: opts.emissive ?? 0 },
      uBands: { value: opts.bands ?? 0 },
      uSeed: { value: opts.seed ?? 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec3 vLocalPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vUv = uv;
        vLocalPos = normal;
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      uniform vec3 uSunPos;
      uniform vec3 uColor;
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform float uEmissive;
      uniform float uBands;
      uniform float uSeed;
      uniform float uOpacity;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec3 vLocalPos;

      float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164)) + uSeed) * 43758.5453); }
      float noise(vec3 p) {
        vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }

      void main() {
        ${LOGDEPTH_FRAG}
        vec3 n = normalize(vNormal);
        vec3 base = uColor;
        if (uHasMap > 0.5) {
          base = texture2D(uMap, vUv).rgb;
        } else if (uBands > 0.0) {
          float lat = vLocalPos.z;
          float turb = fbm(vLocalPos * 4.0) * 0.35;
          float band = sin((lat + turb * 0.15) * uBands * 3.14159);
          base = uColor * (0.82 + 0.18 * band) * (0.9 + 0.2 * fbm(vLocalPos * vec3(2.0, 2.0, 18.0)));
        } else {
          float d = fbm(vLocalPos * 3.0) * 0.6 + fbm(vLocalPos * 14.0) * 0.4;
          base = uColor * (0.7 + 0.6 * d);
        }
        if (uEmissive > 0.0) {
          vec3 v = normalize(-vWorldPos);
          float mu = clamp(dot(n, v), 0.0, 1.0);
          float limb = 0.4 + 0.6 * pow(mu, 0.55);
          float gran = 0.92 + 0.08 * fbm(vLocalPos * 60.0);
          gl_FragColor = vec4(base * uEmissive * limb * gran, uOpacity);
          return;
        }
        vec3 l = normalize(uSunPos - vWorldPos);
        float ndl = dot(n, l);
        float diffuse = max(ndl, 0.0);
        float terminator = smoothstep(-0.02, 0.08, ndl);
        vec3 col = base * (diffuse * 1.15 * terminator + 0.004);
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
    transparent: false,
  });
}
