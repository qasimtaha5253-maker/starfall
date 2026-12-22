import {
  Color,
  type Camera,
  type Material,
  type Mesh,
  type Object3D,
  Raycaster,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { TilesRenderer } from '3d-tiles-renderer';
import {
  GLTFExtensionsPlugin,
  GeneratedSurfacePlugin,
  GoogleCloudAuthPlugin,
  TilesFadePlugin,
  UnloadTilesPlugin,
  XYZTilesOverlay,
} from '3d-tiles-renderer/plugins';
import { RELATIVITY_VERT_PARS, VIEW_BOOST } from '../../engine/relativity';
import { SHADOW_GLSL, setShadowUniforms, shadowUniforms, type BodyShadows } from '../../engine/shadows';

export type TilesSource = 'google' | 'imagery';

export interface Attribution {
  source: TilesSource;
  /** Google logo should be shown. */
  logo: boolean;
  text: string;
}

/**
 * Free fallback imagery when no Google key is configured: EOX Sentinel-2
 * cloudless 2016 (CC BY 4.0). Override with VITE_IMAGERY_URL.
 */
export const DEFAULT_IMAGERY_URL =
  'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg';
export const DEFAULT_IMAGERY_ATTRIBUTION =
  'Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016), CC BY 4.0';

/** Shared uniforms injected into every tile material. */
const TILE_UNIFORMS = {
  uTilesOpacity: { value: 1 },
  uSunDirEcef: { value: new Vector3(1, 0, 0) },
  uCamEcef: { value: new Vector3() },
  uCamUp: { value: new Vector3(0, 0, 1) },
  uCamAlt: { value: 0 },
  uHazeColor: { value: new Color(0.45, 0.62, 0.92) },
  uExposure: { value: 1.0 },
  /** 0..1 strength of the added aerial perspective (grows with altitude). */
  uHazeScale: { value: 1 },
  /**
   * Night-side multiplier. The photogrammetry has daylight baked in, so by
   * default night only tints it (readable streets); "Realistic lighting" makes
   * it nearly black.
   */
  uNightFloor: { value: new Color(0.012, 0.016, 0.03) },
  /** Light left in the Moon's umbra (the sky's twilight glow), as a share of daylight. */
  uEclipseFloor: { value: new Color(0.05, 0.055, 0.075) },
  ...shadowUniforms(),
  uViewBoost: VIEW_BOOST,
};

/** The Moon's shadow on Earth and the light left inside it, for every tile material. */
export function setTileShadows(sh: BodyShadows, floor: number): void {
  setShadowUniforms(TILE_UNIFORMS, sh);
  TILE_UNIFORMS.uEclipseFloor.value.setRGB(0.85 * floor, 0.95 * floor, 1.2 * floor);
}

/** Sets the night-side floor colour used by every tile material. */
export function setTileNightFloor(r: number, g: number, b: number): void {
  TILE_UNIFORMS.uNightFloor.value.setRGB(r, g, b);
}

const TILE_FRAG_PARS = /* glsl */ `
uniform float uTilesOpacity;
uniform vec3 uSunDirEcef;
uniform vec3 uCamEcef;
uniform vec3 uCamUp;
uniform float uCamAlt;
uniform vec3 uHazeColor;
uniform float uExposure;
uniform float uHazeScale;
uniform vec3 uNightFloor;
uniform vec3 uEclipseFloor;
${SHADOW_GLSL}
varying vec3 vSfWorld;
float sfBayer(vec2 p) {
  // 4x4 ordered dither in [0,1)
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int i = x + y * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
  return (m[i] + 0.5) / 16.0;
}
// ∫ exp(-h/H) ds along a straight segment from altitude h0 to h1 of length d (flat-earth approximation).
float sfOpticalDepth(float h0, float h1, float d, float H) {
  float dh = h1 - h0;
  if (abs(dh) < 1.0) return d * exp(-h0 / H);
  return d * H * (exp(-h0 / H) - exp(-h1 / H)) / dh;
}
`;

const TILE_FRAG_MAIN = /* glsl */ `
  if (sfBayer(gl_FragCoord.xy) > uTilesOpacity) discard;
  vec3 sfP = vSfWorld + uCamEcef;
  vec3 sfUp = normalize(sfP);
  float sfElev = dot(sfUp, uSunDirEcef);
  float sfDay = smoothstep(-0.10, 0.10, sfElev);
  vec3 sfTint = mix(vec3(1.0, 0.6, 0.38), vec3(1.0), smoothstep(0.02, 0.3, sfElev));
  float sfSun = mix(0.72, 1.0, smoothstep(0.0, 0.45, sfElev));
  vec3 sfEclipse = uShadowCount > 0 ? mix(uEclipseFloor, vec3(1.0), sunVisible(sfP * 1e-3)) : vec3(1.0);
  vec3 sfCol = gl_FragColor.rgb * uExposure * mix(uNightFloor, sfTint * sfSun * sfEclipse, sfDay);
  // Aerial perspective, metres. Photogrammetry already contains real haze, so
  // near the ground only distant terrain gets a little extra; from orbit the
  // full column is applied so tiles match the globe's atmosphere at hand-over.
  float sfDist = length(vSfWorld);
  float sfH = max(uCamAlt + dot(vSfWorld, uCamUp), 0.0);
  float sfOdR = sfOpticalDepth(max(uCamAlt, 0.0), sfH, sfDist, 8000.0);
  float sfOdM = sfOpticalDepth(max(uCamAlt, 0.0), sfH, sfDist, 1200.0);
  float sfNear = smoothstep(2000.0, 40000.0, sfDist);
  float sfScale = uHazeScale * mix(sfNear, 1.0, smoothstep(0.15, 0.6, uHazeScale));
  vec3 sfExt = exp(-(vec3(5.8e-6, 13.5e-6, 33.1e-6) * sfOdR + 2e-6 * sfOdM) * sfScale);
  vec3 sfIn = uHazeColor * sfEclipse * sfDay * (1.0 - sfExt);
  gl_FragColor.rgb = sfCol * sfExt + sfIn;
`;

/** Adds night darkening, aerial perspective and the dithered cross-fade to a tile material. */
function patchTileMaterial(mat: Material): void {
  if (mat.userData.starfallPatched) return;
  mat.userData.starfallPatched = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, TILE_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSfWorld;\n${RELATIVITY_VERT_PARS}`)
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvSfWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\ngl_Position = relAberrate(gl_Position);',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${TILE_FRAG_PARS}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${TILE_FRAG_MAIN}`);
  };
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${prevKey()}|starfall-tile`;
  mat.needsUpdate = true;
}

const _ray = new Raycaster();
const _origin = new Vector3();

/**
 * Streams Google Photorealistic 3D Tiles (or, without a key, satellite imagery
 * draped on the WGS84 ellipsoid) in the ECEF frame.
 */
export class EarthTiles {
  readonly tiles: TilesRenderer;
  readonly source: TilesSource;
  private readonly imageryAttribution: string;

  constructor(
    renderer: WebGLRenderer,
    camera: Camera,
    options: { googleKey?: string; imageryUrl?: string; imageryLevels?: number },
  ) {
    const key = options.googleKey?.trim();
    if (key) {
      this.source = 'google';
      this.tiles = new TilesRenderer();
      this.tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: key, autoRefreshToken: true }));
      const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
      this.tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
      this.imageryAttribution = '';
    } else {
      this.source = 'imagery';
      this.tiles = new TilesRenderer();
      const overlay = new XYZTilesOverlay({
        url: options.imageryUrl || DEFAULT_IMAGERY_URL,
        levels: options.imageryLevels ?? 16,
      });
      this.tiles.registerPlugin(new GeneratedSurfacePlugin({ overlay, applyOverlayTexture: true }));
      this.imageryAttribution = options.imageryUrl ? 'Imagery: custom source' : DEFAULT_IMAGERY_ATTRIBUTION;
    }
    this.tiles.registerPlugin(new TilesFadePlugin());
    this.tiles.registerPlugin(new UnloadTilesPlugin());
    this.tiles.setCamera(camera);
    this.tiles.setResolutionFromRenderer(camera, renderer);
    this.tiles.addEventListener('load-model', (e: { scene: Object3D }) => {
      e.scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!mesh.isMesh) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach(patchTileMaterial);
      });
    });
  }

  get group(): Object3D {
    return this.tiles.group;
  }

  /**
   * Tile cache limits. Desktop keeps the library defaults (0.3–0.4 GB); phones
   * keep far less resident so 3D tiles can't exhaust GPU memory.
   */
  setMemoryBudget(budget: 'desktop' | 'mobile' | 'tight'): void {
    const MB = 1024 * 1024;
    const cache = this.tiles.lruCache;
    if (budget === 'desktop') return;
    const [min, max, count] = budget === 'mobile' ? [110, 160, 1600] : [60, 90, 900];
    cache.minBytesSize = min * MB;
    cache.maxBytesSize = max * MB;
    cache.minSize = Math.round(count * 0.75);
    cache.maxSize = count;
    this.tiles.downloadQueue.maxJobsPerOrigin = budget === 'mobile' ? 8 : 4;
    this.tiles.parseQueue.maxJobs = 1;
  }

  /** Bytes held by the tile cache (diagnostics). */
  get cachedBytes(): number {
    return (this.tiles.lruCache as unknown as { cachedBytes?: number }).cachedBytes ?? 0;
  }

  setErrorTarget(px: number): void {
    this.tiles.errorTarget = px;
  }

  /**
   * Per-frame update. `camEcef`/`sunDirEcef` are float64 ECEF; `opacity` drives
   * the dithered cross-fade with the globe.
   */
  update(
    renderer: WebGLRenderer,
    camera: Camera,
    camEcef: Vector3,
    camUp: Vector3,
    camAlt: number,
    sunDirEcef: Vector3,
    opacity: number,
  ): void {
    const u = TILE_UNIFORMS;
    u.uTilesOpacity.value = opacity;
    u.uCamEcef.value.copy(camEcef);
    u.uCamUp.value.copy(camUp);
    u.uCamAlt.value = camAlt;
    u.uSunDirEcef.value.copy(sunDirEcef);
    const day = Math.max(0, Math.min(1, (camUp.dot(sunDirEcef) + 0.1) / 0.3));
    u.uHazeColor.value.setRGB(0.12 * day + 0.005, 0.17 * day + 0.006, 0.28 * day + 0.01);
    // ≈0.12 at street level → 1 from ~400 km up (log-scaled with altitude).
    const t = Math.min(1, Math.max(0, Math.log(Math.max(camAlt, 1) / 3000) / Math.log(400_000 / 3000)));
    u.uHazeScale.value = 0.12 + 0.88 * t * t;
    this.tiles.setResolutionFromRenderer(camera, renderer);
    this.tiles.update();
  }

  /** Whether any tile is currently drawn. */
  get hasVisibleTiles(): boolean {
    return this.tiles.visibleTiles.size > 0;
  }

  attribution(): Attribution | null {
    if (!this.hasVisibleTiles) return null;
    if (this.source === 'imagery') return { source: 'imagery', logo: false, text: this.imageryAttribution };
    const parts = this.tiles.getAttributions();
    const text = parts
      .filter((p) => p.type === 'string')
      .map((p) => String(p.value))
      .join('; ');
    return { source: 'google', logo: true, text };
  }

  /**
   * Ray cast against loaded tiles in the layer's camera-relative space
   * (origin = camera). Returns the distance along `dir` or -1.
   */
  raycast(dir: Vector3, origin: Vector3 = _origin.set(0, 0, 0)): number {
    _ray.set(origin, dir);
    _ray.far = 2e6;
    (_ray as Raycaster & { firstHitOnly?: boolean }).firstHitOnly = true;
    const hits = _ray.intersectObject(this.tiles.group, true);
    return hits.length > 0 ? hits[0].distance : -1;
  }

  dispose(): void {
    this.tiles.dispose();
  }
}
