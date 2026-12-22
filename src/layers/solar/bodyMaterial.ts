import { Color, ShaderMaterial, Vector3, type Texture } from 'three';
import type { BodyId } from '../../data/bodies';
import { LOGDEPTH_FRAG, LOGDEPTH_FRAG_PARS, LOGDEPTH_VERT, LOGDEPTH_VERT_PARS } from '../shared/glsl';
import { SHADOW_GLSL, shadowUniforms } from '../../engine/shadows';
import { SATURN_RING_GLSL } from './ringProfile';

/** Procedural surface styles used when no real texture is available. */
export const SurfaceStyle = {
  Rocky: 0,
  Banded: 1,
  Clouds: 2,
  Mars: 3,
  Icy: 4,
  Volcanic: 5,
  Pluto: 6,
  Star: 7,
} as const;
export type SurfaceStyle = (typeof SurfaceStyle)[keyof typeof SurfaceStyle];

interface StyleDef {
  style: SurfaceStyle;
  /** Number of latitude bands (gas giants). */
  bands?: number;
  /** Secondary colour. */
  color2?: string;
  /** Atmosphere rim colour + strength. */
  atmo?: [string, number];
}

const STYLES: Partial<Record<BodyId, StyleDef>> = {
  sun: { style: SurfaceStyle.Star },
  mercury: { style: SurfaceStyle.Rocky, color2: '#6e6a66' },
  venus: { style: SurfaceStyle.Clouds, color2: '#c9a86a', atmo: ['#f3dca0', 0.8] },
  mars: { style: SurfaceStyle.Mars, color2: '#6b3a24', atmo: ['#e0a080', 0.25] },
  jupiter: { style: SurfaceStyle.Banded, bands: 15, color2: '#a8784f', atmo: ['#e8d0b0', 0.35] },
  saturn: { style: SurfaceStyle.Banded, bands: 11, color2: '#c2a46e', atmo: ['#f0e0b8', 0.3] },
  uranus: { style: SurfaceStyle.Banded, bands: 4, color2: '#8fc6cf', atmo: ['#c8f4ff', 0.5] },
  neptune: { style: SurfaceStyle.Banded, bands: 7, color2: '#2f4fb0', atmo: ['#8fb4ff', 0.5] },
  moon: { style: SurfaceStyle.Rocky, color2: '#77746e' },
  io: { style: SurfaceStyle.Volcanic, color2: '#b8742c' },
  europa: { style: SurfaceStyle.Icy, color2: '#9b6b4a' },
  ganymede: { style: SurfaceStyle.Rocky, color2: '#d8d0c4' },
  callisto: { style: SurfaceStyle.Rocky, color2: '#3e3934' },
  titan: { style: SurfaceStyle.Clouds, color2: '#b07a30', atmo: ['#e8a850', 0.9] },
  enceladus: { style: SurfaceStyle.Icy, color2: '#b9d6e6' },
  triton: { style: SurfaceStyle.Icy, color2: '#c89a8a', atmo: ['#d8e8ff', 0.1] },
  pluto: { style: SurfaceStyle.Pluto, color2: '#f2e6d4' },
  iapetus: { style: SurfaceStyle.Rocky, color2: '#2a221c' },
};

export interface BodyMaterialOptions {
  id: BodyId;
  color: string;
  map?: Texture | null;
  /** Emissive HDR multiplier (Sun). */
  emissive?: number;
  seed?: number;
  /** Receives Saturn's ring shadow. */
  ringShadow?: boolean;
}

/**
 * Lit body material: Lambert diffuse from the Sun's camera-relative position,
 * real texture when available or a procedural surface otherwise, atmosphere
 * rim, limb darkening for the Sun, ring shadows for Saturn, and the shadows of
 * neighbouring moons and planets.
 */
export function createBodyMaterial(opts: BodyMaterialOptions): ShaderMaterial {
  const style = STYLES[opts.id] ?? { style: SurfaceStyle.Rocky };
  const atmo = style.atmo ?? ['#000000', 0];
  return new ShaderMaterial({
    uniforms: {
      uSunPos: { value: new Vector3() },
      uColor: { value: new Color(opts.color).convertSRGBToLinear() },
      uColor2: { value: new Color(style.color2 ?? opts.color).convertSRGBToLinear() },
      uAtmoColor: { value: new Color(atmo[0]).convertSRGBToLinear() },
      uAtmoStrength: { value: atmo[1] },
      uMap: { value: opts.map ?? null },
      uHasMap: { value: opts.map ? 1 : 0 },
      uEmissive: { value: opts.emissive ?? 0 },
      uBands: { value: style.bands ?? 0 },
      uSeed: { value: opts.seed ?? 0 },
      uOpacity: { value: 1 },
      uSunDirBody: { value: new Vector3(1, 0, 0) },
      uRingShadow: { value: opts.ringShadow ? 1 : 0 },
      ...shadowUniforms(),
    },
    defines: { STYLE: style.style, EARTH_SHADOW: opts.id === 'moon' ? 1 : 0 },
    vertexShader: /* glsl */ `
      ${LOGDEPTH_VERT_PARS}
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec3 vLocalNormal;
      varying vec3 vLocalPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vUv = uv;
        vLocalNormal = normal;
        vLocalPos = position;
        gl_Position = projectionMatrix * viewMatrix * wp;
        ${LOGDEPTH_VERT}
      }
    `,
    fragmentShader: /* glsl */ `
      ${LOGDEPTH_FRAG_PARS}
      ${SATURN_RING_GLSL}
      ${SHADOW_GLSL}
      uniform vec3 uSunPos;
      uniform vec3 uColor;
      uniform vec3 uColor2;
      uniform vec3 uAtmoColor;
      uniform float uAtmoStrength;
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform float uEmissive;
      uniform float uBands;
      uniform float uSeed;
      uniform float uOpacity;
      uniform vec3 uSunDirBody;
      uniform float uRingShadow;
      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec2 vUv;
      varying vec3 vLocalNormal;
      varying vec3 vLocalPos;

      float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164)) + uSeed) * 43758.5453); }
      float noise(vec3 p) {
        vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
      float craters(vec3 p) {
        float c = 0.0;
        for (int i = 0; i < 3; i++) {
          vec3 q = p * (3.0 + float(i) * 4.0);
          vec3 cell = floor(q);
          vec3 f = fract(q) - 0.5 - (vec3(hash(cell), hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.5;
          float r = 0.18 + 0.2 * hash(cell + 1.3);
          float d = length(f) / r;
          c += (smoothstep(1.0, 0.7, d) * -0.4 + smoothstep(0.9, 1.0, d) * smoothstep(1.15, 1.0, d) * 0.4) * step(0.55, hash(cell + 9.1));
        }
        return c;
      }

      vec3 surface(vec3 n) {
        float lat = n.z;
        #if STYLE == 1
          float lon0 = atan(n.y, n.x);
          vec3 q = vec3(cos(lon0) * 2.0, sin(lon0) * 2.0, lat * 9.0);
          float turb = fbm(q + uSeed) - 0.5;
          float warpedLat = lat + turb * 0.035 + 0.01 * sin(lon0 * 6.0 + lat * 40.0);
          // Belts/zones of uneven width: sum of two band frequencies
          float b = 0.6 * sin(warpedLat * uBands * 3.14159) + 0.4 * sin(warpedLat * uBands * 2.1 * 3.14159 + 1.3);
          float fine = fbm(vec3(lon0 * 1.5, lat * 60.0, uSeed));
          vec3 c = mix(uColor2, uColor, smoothstep(-0.6, 0.6, b));
          c = mix(c, vec3(0.95, 0.92, 0.86) * uColor, smoothstep(0.55, 0.9, b) * 0.5);
          c *= 0.9 + 0.2 * fine;
          c = mix(c, uColor * 0.8, smoothstep(0.75, 0.95, abs(lat)));
          // Great Red Spot (Jupiter only: band count gate)
          float lon = atan(n.y, n.x);
          vec2 spot = vec2(lon - 1.2, (lat + 0.37) * 2.2);
          float sp = smoothstep(0.22, 0.12, length(spot * vec2(1.0, 1.6)));
          c = mix(c, uColor2 * vec3(1.35, 0.75, 0.6), sp * step(14.0, uBands));
          return c;
        #elif STYLE == 2
          float sw = fbm(n * 2.5 + vec3(0.0, 0.0, fbm(n * 4.0) * 2.0));
          return mix(uColor2, uColor, 0.55 + 0.45 * sw) * (0.9 + 0.1 * sin(lat * 12.0 + sw * 4.0));
        #elif STYLE == 3
          float d = fbm(n * 2.2 + 3.0);
          vec3 c = mix(uColor, uColor2, smoothstep(0.45, 0.65, d));
          c *= 0.85 + 0.3 * fbm(n * 18.0) + craters(n) * 0.25;
          c = mix(c, vec3(0.92, 0.9, 0.88), smoothstep(0.972, 0.982, abs(lat) + 0.01 * fbm(n * 20.0)));
          return c;
        #elif STYLE == 4
          float lines = smoothstep(0.48, 0.5, fbm(n * 6.0)) * smoothstep(0.52, 0.5, fbm(n * 6.0));
          return mix(uColor, uColor2, lines * 0.8 + fbm(n * 3.0) * 0.25);
        #elif STYLE == 5
          float v = fbm(n * 5.0);
          vec3 c = mix(uColor, uColor2, smoothstep(0.45, 0.7, v));
          float spots = smoothstep(0.78, 0.82, fbm(n * 9.0 + 4.0));
          return mix(c, vec3(0.15, 0.08, 0.04), spots);
        #elif STYLE == 6
          float heart = smoothstep(0.55, 0.35, length(vec2(atan(n.y, n.x) - 3.0, (lat - 0.25) * 1.8)));
          vec3 c = uColor * (0.75 + 0.5 * fbm(n * 6.0));
          return mix(c, uColor2, heart);
        #else
          float d = fbm(n * 3.0) * 0.6 + fbm(n * 14.0) * 0.4;
          vec3 c = mix(uColor2, uColor, d) * (1.0 + craters(n) * 0.6);
          return c;
        #endif
      }

      void main() {
        ${LOGDEPTH_FRAG}
        vec3 n = normalize(vNormal);
        vec3 ln = normalize(vLocalNormal);
        vec3 base = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb : surface(ln);
        vec3 v = normalize(-vWorldPos);
        #if STYLE == 7
          float mu = clamp(dot(n, v), 0.0, 1.0);
          float limb = 0.35 + 0.65 * pow(mu, 0.6);
          float gran = 0.85 + 0.3 * fbm(ln * 80.0 + uSeed);
          vec3 sunCol = vec3(1.0, 0.93, 0.82) * mix(vec3(1.0, 0.75, 0.5), vec3(1.0), mu);
          if (uHasMap > 0.5) { sunCol *= texture2D(uMap, vUv).rgb * 1.7; gran = 1.0; }
          gl_FragColor = vec4(sunCol * uEmissive * limb * gran, uOpacity);
          return;
        #endif
        vec3 l = normalize(uSunPos - vWorldPos);
        float ndl = dot(n, l);
        float diffuse = max(ndl, 0.0);
        float lit = diffuse * smoothstep(-0.03, 0.06, ndl);
        if (uRingShadow > 0.5) {
          vec3 sd = normalize(uSunDirBody);
          float t = -vLocalPos.z / sd.z;
          if (t > 0.0) {
            float r = length((vLocalPos + sd * t).xy);
            lit *= 1.0 - 0.85 * saturnRingOpacity(r);
          }
        }
        // Shadows of the other bodies of this system (eclipses, moon transits)
        float sunFrac = 1.0;
        vec3 refracted = vec3(0.0);
        if (uShadowCount > 0 && ndl > -0.05) {
          sunFrac = sunVisible(vLocalPos);
          #if EARTH_SHADOW == 1
            // Sunlight bent through Earth's atmosphere into the umbra: deep red near its
            // centre, copper further out, a hint of ozone blue at the rim. Far brighter than
            // life (≈1/10 000 of full moonlight), as a long exposure shows it.
            vec3 a = shadowAngles(vLocalPos, uShadowCasters[0]);
            float e = clamp(a.z / (a.y - a.x), 0.0, 1.3);
            vec3 glow = mix(vec3(0.085, 0.015, 0.0055), vec3(0.24, 0.072, 0.03), smoothstep(0.15, 0.95, e));
            glow = mix(glow, vec3(0.21, 0.13, 0.1), smoothstep(0.86, 1.06, e));
            refracted = glow * (1.0 - sunFrac);
          #endif
        }
        vec3 col = base * lit * 1.1 * (sunFrac + refracted) + base * 0.002;
        // Atmosphere rim (forward-lit)
        float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 3.0);
        col += uAtmoColor * uAtmoStrength * rim * smoothstep(-0.25, 0.3, ndl) * 0.6 * sunFrac;
        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}
