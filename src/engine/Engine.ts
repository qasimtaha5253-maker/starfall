import { Color, Matrix3, NoToneMapping, Quaternion, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { useStore } from '../state/store';
import { UniverseCamera } from './camera';
import type { FrameContext } from './FrameContext';
import { LayeredRenderer } from './LayeredRenderer';
import { AutoQuality } from './autoQuality';
import { deviceTier, settingsFor, type QualitySettings, type QualityTier } from './quality';
import { savedAutoTier, useSettings } from '../state/settings';
import { eclipseTitle, solarEclipseViewpoint, type Eclipse } from './eclipses';
import { VIEW_BOOST, aberrate, viewBeta } from './relativity';
import { createBodyShadows, findShadows, sunlightAt } from './shadows';
import { SimClock } from './time';
import { Universe } from './Universe';
import { ecefToGeodetic, enuToEcefMatrix, geodeticToEcef, intersectRayEllipsoid } from './frames';
import { smoothstep } from './lod';
import { SolarSystemLayer } from '../layers/solar/SolarSystemLayer';
import { StarsLayer, proceduralStars } from '../layers/stars/StarsLayer';
import { loadStarCatalog, type StarCatalog } from '../data/stars';
import { ExtragalacticLayer, type GalaxyRecord } from '../layers/extragalactic/ExtragalacticLayer';
import { GalaxyLayer, type NotableObject } from '../layers/galaxy/GalaxyLayer';
import type { MilkyWayParticles } from '../layers/galaxy/milkyWayParticles';
import { EarthLayer } from '../layers/earth/EarthLayer';
import { EarthOverlayLayer } from '../layers/earth/EarthOverlayLayer';
import { setTileNightFloor, setTileShadows } from '../layers/earth/EarthTiles';
import { EarthLabels } from '../layers/earth/EarthLabels';
import { decodeEarthLines, type EarthLabels as EarthLabelData } from '../data/earthData';
import { InputManager } from '../nav/InputManager';
import { NavWorld, type DeepFocus } from '../nav/NavWorld';
import { CloseupLayer, type StarFocus } from '../layers/closeup/CloseupLayer';
import { CosmosLayer } from '../layers/cosmos/CosmosLayer';
import {
  CMB_RADIUS_LY,
  OBSERVABLE,
  OBSERVABLE_RADIUS_LY,
  STRUCTURES,
  structurePositionLy,
} from '../layers/cosmos/structures';
import { generateWeb, loadSurvey } from '../data/cosmos';
import { loadTexture } from '../data/assets';
import { OrbitController } from '../nav/OrbitController';
import { FlyTo } from '../nav/FlyTo';
import { FreeFlight } from '../nav/FreeFlight';
import { TargetRegistry, placeSpec, type Target } from '../nav/targets';
import type { Layer } from './Layer';
import type { BodyId } from '../data/bodies';
import type { MoonElements } from './Universe';
import { LabelOverlay, type LabelCandidate, type LabelKind } from '../ui/labels/LabelOverlay';
import { ECL_TO_GAL, GAL_TO_ECL, SUN_GALACTIC_LY, galacticLyToEclipticMeters } from './frames';
import { apparentMagnitude } from './photometry';
import { METERS_PER_AU, METERS_PER_KM, METERS_PER_LY } from './units';
import { PostFX } from './PostFX';
import { setMaxAnisotropy, setTextureBudget } from '../data/assets';
import type { SmallBody } from '../../api/sbdb';
import { estimateDistance, galaxyDiameterKly, mapMorphology, type SesameResult } from '../search/sesame';
import { directionTarget, skyTarget, smallBodyTarget } from '../search/skyTargets';
import { cartesianToSpherical, raDecToEquatorial, EQJ_TO_GAL } from './frames';
import { slugify, type ViewState } from '../state/deeplink';
import { placeFraming, type PlaceKind } from '../search/placeFraming';
import { StreetViewMode } from '../streetview/StreetViewMode';
import { IntroFall, START_VIEW } from '../nav/IntroFall';
import { starPositionAt } from '../data/starMotion';
import { ConstellationsLayer } from '../layers/stars/ConstellationsLayer';
import { GridLayer } from '../layers/stars/GridLayer';
import { GRID_COLORS, GRID_IDS, gridLabels, type GridLabel, type GridId } from '../data/grids';
import { ExoplanetLayer } from '../layers/exo/ExoplanetLayer';
import {
  exoHostId,
  exoPlanetId,
  isExoplanetCatalog,
  semiMajorAxisAU,
  type ExoHost,
  type ExoplanetCatalog,
} from '../data/exoplanets';
import { CRAFT_COLORS, SpacecraftLayer } from '../layers/craft/SpacecraftLayer';
import { isSpacecraftData, spacecraftInfo, type SpacecraftId, type TleRecord } from '../data/spacecraft';
import type { TleAnswer } from '../../api/tle';
import {
  figureStars,
  isConstellationData,
  type Constellation,
  type ConstellationData,
} from '../data/constellations';

const IDENTITY3 = new Matrix3();
const TELEMETRY_INTERVAL = 0.1; // s
/** Playback speed of a visited eclipse: 10 min/s shows a whole one in about half a minute. */
const ECLIPSE_RATE = 600;
const _labelDir = new Vector3();
const _skyRel = new Vector3();
const _skyCorner = new Vector3();
const _boost = new Vector3();
const _flareDir = new Vector3();
const _flareView = new Vector3();
const _flareQ = new Quaternion();
const _labelDir2 = new Vector3();
const _labelOrigin = new Vector3();
const _exoPos = new Vector3();
const _markerPos = new Vector3();
const _craftPos = new Vector3();

/** NORAD catalogue numbers of the Earth orbiters (for /api/tle answers). */
const NORAD_IDS: Record<number, SpacecraftId> = { 25544: 'iss', 20580: 'hubble' };
/** How far from a selected craft the camera keeps riding along with it (m). */
const CRAFT_FOLLOW_RANGE = 2e6;
/** Coordinate grid labels (fixed directions, built once). */
const GRID_LABELS = Object.fromEntries(GRID_IDS.map((id) => [id, gridLabels(id)])) as Record<
  GridId,
  GridLabel[]
>;

export type NavMode = 'orbit' | 'free' | 'streetview';

/** Phones and tablets: touch-first, small screen, tight GPU memory. */
export const IS_MOBILE =
  typeof matchMedia !== 'undefined' &&
  (matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600);

/** The tier to start with: the user's choice, what automatic quality settled on, or a guess. */
function initialTier(): QualityTier {
  const { quality } = useSettings.getState();
  if (quality !== 'auto') return quality;
  const guess = deviceTier({ mobile: IS_MOBILE, cores: navigator.hardwareConcurrency || 4 });
  return savedAutoTier() ?? guess;
}

function tierSettings(tier: QualityTier): QualitySettings {
  return settingsFor(tier, {
    mobile: IS_MOBILE,
    dpr: window.devicePixelRatio || 1,
    chosen: useSettings.getState().quality !== 'auto',
  });
}

/** How far automatic quality may go up: High is only ever chosen by hand on a phone. */
const AUTO_CEILING: QualityTier = IS_MOBILE ? 'medium' : 'high';

const FRAME_LABELS = {
  ecef: 'Earth-fixed (ECEF)',
  inertial: (name: string) => `${name}-centred inertial`,
  helio: 'Heliocentric ecliptic J2000',
};

/**
 * The 3D engine. Plain TypeScript, independent of React: it owns the WebGL
 * renderer, the float64 universe model and camera, the layer stack and the
 * animation loop, and publishes telemetry to the Zustand store.
 */
export class Engine {
  readonly renderer: WebGLRenderer;
  readonly clock = new SimClock();
  readonly universe = new Universe();
  readonly camera = new UniverseCamera();
  readonly layered: LayeredRenderer;
  readonly postfx: PostFX;
  readonly input: InputManager;
  readonly nav: NavWorld;
  readonly orbit: OrbitController;
  readonly flight: FlyTo;
  /** The opening fall into Earth orbit, while it plays. */
  intro: IntroFall | null = null;
  readonly free: FreeFlight;
  readonly targets: TargetRegistry;
  mode: NavMode = 'orbit';
  /** Called when a flight is cancelled by user input. */
  onUserInterrupt: (() => void) | null = null;
  quality: QualitySettings = tierSettings(initialTier());
  /** Steps the tier while the user leaves quality on Auto. */
  private auto = new AutoQuality(this.quality.tier, AUTO_CEILING);
  /** Diagnostics (shown with ?diag): WebGL context losses and recoveries. */
  readonly diag = { contextLost: 0, contextRestored: 0, lastError: '' };

  readonly earthLayer: EarthLayer;
  readonly earthOverlay: EarthOverlayLayer;
  readonly earthLabels: EarthLabels;
  readonly streetView: StreetViewMode;
  readonly solarLayer: SolarSystemLayer;
  readonly starsLayer: StarsLayer;
  /** Constellation figures and IAU boundaries. */
  readonly constellationsLayer: ConstellationsLayer;
  readonly gridLayer = new GridLayer();
  /** Constellations with the distinct stars of each figure (for name labels). */
  private constellations: { list: Constellation[]; stars: Uint32Array[] } | null = null;
  /** The planetary system of the exoplanet host in view. */
  readonly exoplanetLayer: ExoplanetLayer;
  exoplanets: ExoplanetCatalog | null = null;
  private exoTimer = 0;
  private exoNearest: ExoHost | null = null;
  /** Spacecraft: models, icons and orbits / trajectories. */
  readonly spacecraftLayer: SpacecraftLayer;
  /** Settles once the spacecraft file has loaded (or failed to). */
  readonly spacecraftReady: Promise<void>;
  private resolveSpacecraft: () => void = () => undefined;
  /** The craft the camera rides along with, and where it was last frame (anchor frame). */
  private craftFollow: { id: SpacecraftId; rel: Vector3; anchor: string } | null = null;
  /** 3D close-up of the selected (or approached) star. */
  readonly closeupLayer: CloseupLayer;
  readonly extragalacticLayer: ExtragalacticLayer;
  /** Survey galaxies, the cosmic web and the CMB: the observable universe. */
  readonly cosmosLayer: CosmosLayer;
  private cosmosState: 'idle' | 'loading' | 'ready' = 'idle';
  private cmbState: 'idle' | 'loading' | 'done' = 'idle';
  readonly galaxyLayer: GalaxyLayer;

  stars: StarCatalog | null = null;
  /** Resolves once stars, galaxies and objects are loaded (deep links wait for it). */
  readonly catalogsReady: Promise<void>;
  private resolveCatalogs: () => void = () => undefined;
  /** Settles once the exoplanet file has loaded (or failed to). */
  readonly exoplanetsReady: Promise<void>;
  private resolveExoplanets: () => void = () => undefined;
  /** Run-time targets that get an on-screen marker label (search results). */
  private readonly markers = new Map<string, LabelKind>();
  private groundProbeTimer = 0;
  private lastRealistic: boolean | null = null;
  /** Resolved targets used for close-ups and deep-sky navigation, by id. */
  private readonly focusCache = new Map<
    string,
    { target: Target | null; deep: DeepFocus | null; star: StarFocus | null }
  >();
  readonly labels: LabelOverlay;
  private readonly labelCandidates: LabelCandidate[] = [];
  private readonly labelPool: LabelCandidate[] = [];
  private running = false;
  private readonly governor = { ema: 1 / 60, scale: 1, cooldown: 3 };
  private lastTime = 0;
  private veil = 0;
  private qualityChosen = false;
  private telemetryTimer = 0;
  private fpsAccum = { frames: 0, time: 0 };
  private prevRel = new Vector3();
  private prevRelBody = '';
  private speed = 0;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private maxPointSize: number | null = null;
  private readonly flare = {
    id: '',
    strength: 0,
    next: { x: 0, y: 0, threshold: 1, color: new Color() },
  };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.catalogsReady = new Promise((r) => (this.resolveCatalogs = r));
    this.exoplanetsReady = new Promise((r) => (this.resolveExoplanets = r));
    this.spacecraftReady = new Promise((r) => (this.resolveSpacecraft = r));
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NoToneMapping;
    setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    // Phones: half-size textures (the 4k set alone is several hundred MB of GPU memory).
    setTextureBudget(IS_MOBILE || this.quality.tier === 'low' ? 2048 : 4096);
    // If the GPU drops the context (out of memory), keep the page alive, then
    // come back at a lower resolution with a smaller tile cache.
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.diag.contextLost++;
      console.warn('[starfall] WebGL context lost — waiting for the browser to restore it');
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.diag.contextRestored++;
      this.governor.scale = Math.max(0.5, this.governor.scale * 0.7);
      this.earthLayer.tiles.setMemoryBudget('tight');
      this.resize();
      if (useSettings.getState().quality === 'auto') this.applyTier(this.auto.stepDown());
      useStore.getState().showToast('Graphics memory ran low — quality reduced');
    });

    this.universe.update(this.clock.astro);

    // Layers, far → near
    this.cosmosLayer = new CosmosLayer();
    this.extragalacticLayer = new ExtragalacticLayer();
    this.galaxyLayer = new GalaxyLayer(
      this.renderer,
      this.quality.tier === 'high' ? 2048 : this.quality.tier === 'medium' ? 1024 : 512,
    );
    this.starsLayer = new StarsLayer();
    this.constellationsLayer = new ConstellationsLayer();
    this.closeupLayer = new CloseupLayer();
    this.exoplanetLayer = new ExoplanetLayer();
    this.solarLayer = new SolarSystemLayer(
      this.universe,
      this.quality.sphereSegments,
      this.quality.atmosphereSteps,
      Math.min(12_000, this.quality.asteroids),
    );
    this.earthLayer = new EarthLayer(this.renderer, {
      googleKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY,
      imageryUrl: import.meta.env.VITE_IMAGERY_URL,
      imageryLevels: Number(import.meta.env.VITE_IMAGERY_LEVELS) || undefined,
      debugFixture: new URLSearchParams(location.search).has('debug'),
    });
    if (IS_MOBILE) this.earthLayer.tiles.setMemoryBudget('mobile');
    this.earthOverlay = new EarthOverlayLayer();
    this.spacecraftLayer = new SpacecraftLayer();
    this.earthLabels = new EarthLabels(this.earthLayer);
    this.streetView = new StreetViewMode(this, import.meta.env.VITE_GOOGLE_MAPS_API_KEY || undefined);
    this.layered = new LayeredRenderer(this.renderer);
    for (const l of this.layers) this.layered.add(l);
    this.postfx = new PostFX(this.renderer, this.layered, this.quality);

    // Navigation
    this.nav = new NavWorld(this.universe, this.camera);
    this.nav.deepFocusProvider = () => this.deepFocus();
    this.orbit = new OrbitController(this.nav);
    this.input = new InputManager(canvas);
    this.input.handler = this.orbit;
    this.flight = new FlyTo(this.nav, this.camera);
    this.free = new FreeFlight(this.nav, this.orbit);
    this.free.onThrottleChange = (t) => useStore.getState().setThrottle(t);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const engine = this;
    this.targets = new TargetRegistry({
      universe: this.universe,
      get stars() {
        return engine.stars;
      },
      get galaxies() {
        return engine.extragalacticLayer?.galaxies ?? [];
      },
      get objects() {
        return engine.galaxyLayer?.objects ?? [];
      },
      starYears: () => engine.clock.years,
      get exoplanets() {
        return engine.exoplanets;
      },
      get spacecraft() {
        return engine.spacecraftLayer?.ephemeris ?? null;
      },
    });
    // Any user input cancels a flight cleanly (the camera stays where it is).
    this.input.onAnyInput = () => {
      if (this.mode === 'streetview' && this.streetView.status === 'flying') {
        this.streetView.exit(); // interrupting the drop cancels Street View
        return;
      }
      if (this.flight.active) {
        this.flight.cancel();
        this.onUserInterrupt?.();
        useStore.getState().setFlying(null);
      }
    };
    this.input.onMouseMove = (dx, dy) => this.free.look(dx, dy);
    this.input.onKeyDown = (e) => this.onKey(e);
    canvas.addEventListener('click', () => {
      if (
        this.mode === 'free' &&
        matchMedia('(pointer: fine)').matches &&
        document.pointerLockElement !== canvas
      ) {
        // Browsers refuse for a moment after Esc; the hint keeps asking for a click.
        void Promise.resolve(canvas.requestPointerLock?.()).catch(() => undefined);
      }
    });
    // 3D tiles take part in picking (zoom-to-cursor onto buildings and terrain).
    this.nav.extraPickers.push((origin, dir) => {
      if (origin.distanceToSquared(this.camera.position) > 1e-6) return null;
      const earth = this.universe.get('earth');
      const toEcef = this.camera.bodyRotationInAnchor(this.universe, earth).transpose();
      const d = this.earthLayer.raycastFromCamera(dir.clone().applyMatrix3(toEcef));
      if (d < 0) return null;
      return { body: earth, point: origin.clone().addScaledVector(dir, d), distance: d };
    });
    useStore
      .getState()
      .setDevNotice(
        this.earthLayer.tiles.source === 'google'
          ? null
          : 'No Google Maps API key: showing Sentinel-2 imagery instead of photorealistic 3D tiles.',
      );

    this.labels = new LabelOverlay(document.getElementById('labels-root') ?? document.body);
    // Taps select labelled objects (labels themselves never capture input).
    this.orbit.tapHandler = (x, y) => this.handleTap(x, y, false);
    this.orbit.doubleTapHandler = (x, y) => this.handleTap(x, y, true);
    // Long-press on the ground (below 40 km): Street View at that spot, like Google Maps.
    this.orbit.longPressHandler = (x, y) => {
      if (!this.streetView.available) return;
      const spot = this.groundAt(x, y);
      if (spot) void this.streetView.enter(spot);
    };

    useSettings.getState().setTier(this.quality.tier);
    useSettings.subscribe((s, prev) => {
      if (s.quality !== prev.quality) this.qualityChosen = true;
      if (s.reduceMotion !== prev.reduceMotion) this.applyMotion();
    });
    this.applyMotion();

    this.setInitialView();
    void this.loadCatalogs();
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  get layers(): Layer[] {
    return [
      this.cosmosLayer,
      this.extragalacticLayer,
      this.galaxyLayer,
      this.gridLayer,
      this.constellationsLayer,
      this.starsLayer,
      this.closeupLayer,
      this.exoplanetLayer,
      this.solarLayer,
      this.earthLayer,
      this.earthOverlay,
      // Last: drawn over Earth's 3D tiles, hidden behind planets by its own ray tests.
      this.spacecraftLayer,
    ];
  }

  /** Loads catalogues lazily; big binaries are parsed / generated in workers. */
  private async loadCatalogs(): Promise<void> {
    const base = import.meta.env.BASE_URL;
    const placeholder = (what: string) =>
      console.warn(
        `[starfall] ${what} not found — using a placeholder. Run \`npm run data\` to download the real data.`,
      );
    void fetch(`${base}data/moons.json`)
      .then((r) => (r.ok ? (r.json() as Promise<Record<string, MoonElements>>) : Promise.reject(r.status)))
      .then((m) => (this.universe.moonElements = m))
      .catch(() => placeholder('Moon orbital elements (JPL)'));
    void fetch(`${base}data/asteroids.bin`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then((buf) => {
        const dv = new DataView(buf);
        if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'SFAS')
          throw new Error('bad asteroid file');
        const count = dv.getUint32(8, true);
        const epochJd = dv.getFloat64(16, true);
        this.solarLayer.belt.setRealOrbits(new Float32Array(buf, 24, count * 8), epochJd - 2451545.0);
        this.solarLayer.belt.setLimit(this.quality.asteroids);
      })
      .catch(() => placeholder('Asteroid orbits (JPL SBDB)'));
    void fetch(`${base}data/earth-lines.bin`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then((buf) => this.earthOverlay.setLines(decodeEarthLines(buf)))
      .catch(() => placeholder('Borders and coastlines (Natural Earth)'));
    void fetch(`${base}data/earth-labels.json`)
      .then((r) => (r.ok ? (r.json() as Promise<EarthLabelData>) : Promise.reject(r.status)))
      .then((d) => {
        this.cities = d.cities;
        this.earthLabels.setData(d);
      })
      .catch(() => placeholder('Country and city labels (Natural Earth)'));
    const galaxies = fetch(`${base}data/galaxies.json`)
      .then((r) => r.json() as Promise<GalaxyRecord[]>)
      .then((g) => this.extragalacticLayer.setGalaxies(g))
      .catch((e) => console.warn('Galaxy catalogue unavailable', e));
    const objects = fetch(`${base}data/objects.json`)
      .then((r) => r.json() as Promise<NotableObject[]>)
      .then((o) => this.galaxyLayer.setObjects(o))
      .catch((e) => console.warn('Object catalogue unavailable', e));
    const counts = { low: [40_000, 12_000], medium: [80_000, 20_000], high: [140_000, 30_000] }[
      this.quality.tier
    ];
    const worker = new Worker(new URL('../data/galaxyWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<MilkyWayParticles>) => {
      this.galaxyLayer.setParticles(e.data);
      worker.terminate();
    };
    worker.postMessage({ stars: counts[0], dust: counts[1], seed: 7 });
    try {
      const stars = await loadStarCatalog();
      this.starsLayer.setData(stars);
      this.stars = stars;
    } catch (e) {
      console.warn('Star catalogue unavailable, using a procedural star field', e);
      this.starsLayer.setData(proceduralStars(20_000));
    }
    void fetch(`${base}data/exoplanets.json`)
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : Promise.reject(r.status)))
      .then((d) => {
        if (!isExoplanetCatalog(d)) throw new Error('bad exoplanet file');
        this.exoplanets = d;
        this.focusCache.clear();
      })
      .catch(() => placeholder('Exoplanets (NASA Exoplanet Archive)'))
      .finally(() => this.resolveExoplanets());
    void fetch(`${base}data/spacecraft.json`)
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : Promise.reject(r.status)))
      .then((d) => {
        if (!isSpacecraftData(d)) throw new Error('bad spacecraft file');
        this.spacecraftLayer.ephemeris.setData(d);
        this.focusCache.clear();
        void this.refreshTle(d.tle);
      })
      .catch(() => placeholder('Spacecraft (JPL Horizons, CelesTrak)'))
      .finally(() => this.resolveSpacecraft());
    void fetch(`${base}data/constellations.json`)
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : Promise.reject(r.status)))
      .then((d) => {
        if (!isConstellationData(d)) throw new Error('bad constellation file');
        this.setConstellations(d);
      })
      .catch(() => placeholder('Constellations (Stellarium / IAU)'));
    await Promise.all([galaxies, objects]);
    this.resolveCatalogs();
  }

  /**
   * Orbital elements in the build are as old as the deployment; ISS positions
   * drift by kilometres a day, so fresher ones come from /api/tle (CelesTrak,
   * cached by the CDN for two hours).
   */
  private async refreshTle(built: TleRecord[]): Promise<void> {
    const eph = this.spacecraftLayer.ephemeris;
    const ages = built.map((r) => eph.orbiter(r.id)?.epochJd ?? 0);
    const newest = ages.length ? Math.max(...ages) : 0;
    if (Date.now() / 86_400_000 + 2440587.5 - newest < 0.25) return;
    try {
      const res = await fetch('/api/tle');
      if (!res.ok) return;
      const a = (await res.json()) as TleAnswer;
      const records: TleRecord[] = [];
      for (const t of a.tle ?? []) {
        const id = NORAD_IDS[t.norad];
        if (id) records.push({ id, norad: t.norad, name: t.name, l1: t.l1, l2: t.l2 });
      }
      if (eph.mergeTle(records)) this.focusCache.clear();
    } catch {
      /* keep the built-in elements */
    }
  }

  private setConstellations(d: ConstellationData): void {
    const stars = this.stars;
    this.constellationsLayer.setData(d, stars);
    this.constellations = {
      list: d.constellations,
      stars: stars ? figureStars(d.constellations, stars.count) : [],
    };
  }

  /** Time-lapse rate (simulated seconds per real second; negative runs backwards). Unpauses. */
  setTimeRate(rate: number): void {
    this.clock.rate = rate;
    this.clock.paused = false;
    this.publishTelemetry();
  }

  setTimePaused(paused: boolean): void {
    this.clock.paused = paused;
    this.publishTelemetry();
  }

  /** Jumps the simulated time (Unix ms, ±1 million years from now). */
  setSimTime(ms: number): void {
    this.clock.setMs(ms);
    this.publishTelemetry();
  }

  private cities: EarthLabelData['cities'] = [];

  /** Name of the closest city to a point on Earth within `maxKm`, or null (open ocean, data not loaded). */
  nearestCity(lat: number, lon: number, maxKm: number): string | null {
    const RAD = Math.PI / 180;
    let best: string | null = null;
    let bestCos = Math.cos(maxKm / 6371);
    for (const [name, la, lo] of this.cities) {
      const c =
        Math.sin(lat * RAD) * Math.sin(la * RAD) +
        Math.cos(lat * RAD) * Math.cos(la * RAD) * Math.cos((lo - lon) * RAD);
      if (c > bestCos) {
        bestCos = c;
        best = name;
      }
    }
    return best;
  }

  /** Playback of a visited eclipse stops here (Unix ms). */
  private playUntil: number | null = null;

  /**
   * Sets the clock to an eclipse's greatest moment, paused, and flies to it:
   * above the Moon's shadow for a solar eclipse, to the Moon as seen from
   * Earth for a lunar one.
   */
  flyToEclipse(e: Eclipse): void {
    this.streetView.leaveNow();
    this.clock.setMs(e.peak);
    this.clock.rate = ECLIPSE_RATE;
    this.clock.paused = true;
    this.playUntil = null;
    // The flight starts from this frame's geometry: move the universe there first.
    this.universe.update(this.clock.astro);
    this.camera.updateDerived(this.universe);
    this.select(null);
    // Distance (in radii) at which the globe fills about 70 % of the narrower screen side.
    const half = Math.atan(
      Math.tan((this.camera.fovY * Math.PI) / 360) * Math.min(1, this.width / Math.max(this.height, 1)),
    );
    const radii = 1 / Math.sin(half * 0.7);
    const name = eclipseTitle(e);
    const earth = this.universe.get('earth');
    if (e.body === 'solar') {
      const g = ecefToGeodetic(solarEclipseViewpoint(this.universe).multiplyScalar(earth.radius * radii));
      this.flyTo(
        `view:${placeSpec({ lat: g.lat, lon: g.lon, alt: g.height, heading: 0, pitch: -90 }, name)}`,
      );
    } else {
      const moon = this.targets.resolve('body:moon')!;
      this.flyTo({
        ...moon,
        name,
        viewDistance: moon.radius * radii,
        arrivalDirection: this.universe.get('moon').position.clone().sub(earth.position).normalize(),
      });
    }
    useStore.getState().setEclipse(e);
    this.publishTelemetry();
  }

  /** Plays the visited eclipse at 10 min/s: from first contact, or on from where it was paused. */
  playEclipse(): void {
    const e = useStore.getState().eclipse;
    if (!e) return;
    const ms = this.clock.ms;
    if (this.playUntil === null || ms < e.start || ms >= e.end) this.clock.setMs(e.start);
    this.playUntil = e.end;
    this.setTimeRate(ECLIPSE_RATE);
  }

  /** Back to the real present at real-time rate. */
  timeToNow(): void {
    this.playUntil = null;
    useStore.getState().setEclipse(null);
    this.clock.resetToNow();
    this.publishTelemetry();
  }

  /** Start: Earth orbit, 20 000 km above Toronto, looking at Earth. */
  setInitialView(): void {
    this.camera.anchor = { body: 'earth', rotating: true };
    this.lookAtEarthFrom(START_VIEW.lat, START_VIEW.lon, START_VIEW.altitude);
  }

  /** Resolves once the Earth textures and the star / galaxy catalogues are in (or have failed). */
  get assetsReady(): Promise<void> {
    return Promise.all([this.catalogsReady, this.solarLayer.earthGlobe.whenReady]).then(() => undefined);
  }

  /**
   * Places the camera at the start of the opening fall and holds it there
   * until `intro.play()`; the fall ends exactly at the start view.
   */
  beginIntro(): IntroFall {
    this.flight.cancel();
    this.intro = new IntroFall(this);
    return this.intro;
  }

  /** Places the camera above a geodetic point looking straight down, north up. */
  lookAtEarthFrom(lat: number, lon: number, altitude: number): void {
    this.setEarthView(lat, lon, altitude, 0, -90);
  }

  /**
   * Earth-fixed camera at a geodetic position with heading (deg from north,
   * clockwise) and pitch (deg, −90 = straight down, 0 = horizon).
   */
  setEarthView(lat: number, lon: number, altitude: number, heading: number, pitch: number): void {
    this.camera.setAnchor(this.universe, { body: 'earth', rotating: true });
    geodeticToEcef(lat, lon, altitude, this.camera.position);
    const enu = enuToEcefMatrix(lat, lon).elements;
    const east = new Vector3(enu[0], enu[1], enu[2]);
    const north = new Vector3(enu[3], enu[4], enu[5]);
    const up = new Vector3(enu[6], enu[7], enu[8]);
    const h = (heading * Math.PI) / 180;
    const p = (pitch * Math.PI) / 180;
    const horiz = north.clone().multiplyScalar(Math.cos(h)).addScaledVector(east, Math.sin(h));
    const fwd = horiz.clone().multiplyScalar(Math.cos(p)).addScaledVector(up, Math.sin(p));
    // Camera up: the horizontal heading direction when looking straight down, else local up.
    this.camera.lookDirection(fwd, Math.abs(pitch) > 89.9 ? horiz : up);
    this.orbit.stop();
    this.free.stop();
  }

  /**
   * Instantly places the camera `radii` body radii from a body's centre along
   * `dir` (ecliptic axes, default: from the sunlit side), looking at it.
   */
  jumpToBody(id: BodyId, radii: number, dir?: Vector3): void {
    const body = this.universe.get(id);
    const d = (dir ?? this.universe.get('sun').position.clone().sub(body.position))
      .clone()
      .normalize()
      .applyAxisAngle(new Vector3(0, 0, 1), 0.5)
      .add(new Vector3(0, 0, 0.25))
      .normalize();
    if (id === 'sun') d.set(0.3, -1, 0.2).normalize();
    this.camera.setAnchor(this.universe, { body: 'sun', rotating: false });
    this.camera.position.copy(body.position).addScaledVector(d, body.radius * radii);
    this.camera.lookDirection(d.clone().negate(), new Vector3(0, 0, 1));
    this.orbit.stop();
    this.free.stop();
  }

  /**
   * Places the camera at a galactocentric galactic position (light-years)
   * looking at another, anchored to the Sun (used for deep space views).
   */
  setGalacticView(posLy: Vector3, targetLy: Vector3, upGal = new Vector3(0, 0, 1)): void {
    this.camera.setAnchor(this.universe, { body: 'sun', rotating: false });
    galacticLyToEclipticMeters(posLy, this.camera.position);
    const dir = targetLy.clone().sub(posLy).applyMatrix3(GAL_TO_ECL);
    this.camera.lookDirection(dir, upGal.clone().applyMatrix3(GAL_TO_ECL));
    this.orbit.stop();
    this.free.stop();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.renderer.setAnimationLoop(this.tick);
  }

  stop(): void {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.resize);
    this.input.dispose();
    for (const l of this.layers) l.dispose();
    this.renderer.dispose();
  }

  /**
   * Dynamic resolution: if the frame rate stays below ~52 fps the render scale
   * drops (to at most half resolution); with headroom it climbs back.
   */
  private governResolution(dt: number): void {
    const g = this.governor;
    g.ema = g.ema * 0.95 + dt * 0.05;
    g.cooldown -= dt;
    // Desktop aims for 60 fps; phones for a steady 30 without going below
    // one render pixel per CSS pixel (blurrier than that reads as broken).
    const [low, high] = IS_MOBILE ? [27, 45] : [52, 58.5];
    const maxPr = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
    const minScale = IS_MOBILE ? Math.min(1, 1 / maxPr) : 0.5;
    if (document.hidden) return;
    const fps = 1 / Math.max(g.ema, 1e-3);
    // Changing the tier can cost a frame: only while nothing is moving.
    const still =
      !this.flight.active && !this.intro && this.input.gesture === 'none' && !this.input.keys.size;
    if (useSettings.getState().quality === 'auto' && still)
      this.applyTier(
        this.auto.update({
          dt,
          fps,
          low,
          high,
          atMinScale: g.scale <= minScale * 1.001,
          atFullScale: g.scale >= 1,
        }),
      );
    if (g.cooldown > 0) return;
    let next = g.scale;
    if (fps < low) next = Math.max(minScale, g.scale * 0.85);
    else if (fps > high && g.scale < 1) next = Math.min(1, g.scale * 1.1);
    if (next === g.scale) {
      g.cooldown = 1;
      return;
    }
    // Step down quickly, step up cautiously (each change reallocates buffers).
    g.cooldown = next < g.scale ? 1.5 : 4;
    g.scale = next;
    this.resize();
  }

  /** Fades the view to black (0 = clear), for flights with reduced motion. */
  private setVeil(v: number): void {
    if (v === this.veil) return;
    this.veil = v;
    this.canvas.style.opacity = v > 0 ? String(1 - v) : '';
    this.labels.root.style.opacity = this.canvas.style.opacity;
  }

  /** Applies a tier while running. (The globe's mesh and loaded textures stay as they are.) */
  private applyTier(tier: QualityTier | null): void {
    if (!tier) return;
    this.quality = tierSettings(tier);
    this.postfx.applyQuality(this.quality);
    this.solarLayer.earthGlobe.setAtmosphereSteps(this.quality.atmosphereSteps);
    this.solarLayer.belt.setLimit(this.quality.asteroids);
    setTextureBudget(IS_MOBILE || tier === 'low' ? 2048 : 4096);
    this.governor.cooldown = 3;
    this.resize();
    useSettings.getState().setTier(tier);
  }

  /** The quality setting changed: use the chosen tier, or measure again from the device's own. */
  private chooseQuality(): void {
    this.qualityChosen = false;
    const { quality } = useSettings.getState();
    const tier =
      quality === 'auto'
        ? deviceTier({ mobile: IS_MOBILE, cores: navigator.hardwareConcurrency || 4 })
        : quality;
    this.auto = new AutoQuality(tier, AUTO_CEILING);
    this.governor.scale = 1;
    this.applyTier(tier);
  }

  /** Reduced motion: fades instead of flights, and hardly any glide after a drag. */
  private applyMotion(): void {
    const on = useSettings.getState().reduceMotion;
    this.flight.reducedMotion = on;
    this.orbit.reducedMotion = on;
    document.documentElement.classList.toggle('reduce-motion', on);
  }

  private resize = (): void => {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.pixelRatio =
      Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio) * this.governor.scale;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.postfx.setSize(this.width, this.height);
    this.nav.width = this.width;
    this.nav.height = this.height;
  };

  private frameContext(dt: number): FrameContext {
    const w = this.width * this.pixelRatio;
    const h = this.height * this.pixelRatio;
    const fovRad = (this.camera.fovY * Math.PI) / 180;
    return {
      time: this.clock.astro,
      dt,
      universe: this.universe,
      camera: this.camera,
      width: w,
      height: h,
      aspect: this.width / this.height,
      fovY: this.camera.fovY,
      pixelsPerRadian: h / 2 / Math.tan(fovRad / 2),
      pixelRatio: this.pixelRatio,
      quality: this.quality,
      glare: useStore.getState().overlays.starGlow ? Math.min(this.quality.glare, this.maxGlare()) : 0,
      skyBrightness: this.skyBrightness(),
      sunlight: this.sunlight,
      skyVisible: this.skyVisible(),
    };
  }

  /**
   * Whether any of the view frustum is above Earth's horizon (always true away
   * from Earth). Uses the frustum's four corner rays against the horizon dip.
   */
  private skyVisible(): boolean {
    const earth = this.universe.get('earth');
    const rel = this.camera.relativeTo(this.universe, earth, _skyRel);
    const r = rel.length();
    const alt = r - earth.radius;
    if (alt > 200_000) return true;
    const up = rel.divideScalar(r);
    const R = earth.polarRadius + Math.max(0, this.earthLayer.terrainHeight ?? 0);
    const dip = Math.acos(Math.min(1, R / Math.max(r, R)));
    const t = Math.tan(((this.camera.fovY / 2) * Math.PI) / 180);
    const aspect = this.width / this.height;
    let maxElev = -Infinity;
    for (const [sx, sy] of [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ]) {
      const d = _skyCorner
        .set(sx * t * aspect, sy * t, -1)
        .normalize()
        .applyQuaternion(this.camera.quatEcl);
      maxElev = Math.max(maxElev, Math.asin(Math.max(-1, Math.min(1, d.dot(up)))));
    }
    return maxElev > -dip - 0.02;
  }

  /** The Moon's shadow on Earth this frame, and the share of the Sun visible from the camera near Earth. */
  private readonly earthShadows = createBodyShadows();
  private sunlight = 1;

  private updateEclipse(): void {
    const earth = this.universe.get('earth');
    findShadows(this.universe, earth, this.earthShadows);
    const p = _skyRel.copy(this.camera.ecef).multiplyScalar(1e-3);
    this.sunlight =
      this.earthShadows.count > 0 && p.length() < earth.def.radiusKm + 500
        ? sunlightAt(this.earthShadows, p)
        : 1;
  }

  /** Daylight sky factor from the camera's altitude and the Sun's elevation. */
  private skyBrightness(): number {
    const earth = this.universe.get('earth');
    const rel = this.camera.relativeTo(this.universe, earth, new Vector3());
    const alt = rel.length() - earth.radius;
    if (alt > 120_000) return 0;
    const up = rel.clone().normalize();
    const sunDir = earth.position.clone().negate().normalize();
    const elev = up.dot(sunDir);
    const t = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
    const day = t(elev, -0.18, 0.05);
    const air = 1 - t(alt, 15_000, 90_000);
    // The sky stays bright until the Moon hides nearly all of the Sun; then the stars come out.
    return day * day * (3 - 2 * day) * air * Math.sqrt(t(this.sunlight, 0.0005, 0.12));
  }

  private tick = (now: number): void => {
    const rawDt = Math.max((now - this.lastTime) / 1000, 0);
    const dt = Math.min(rawDt, 0.1);
    this.lastTime = now;

    // Resizing the canvas clears it: only ever before this frame is drawn, never after.
    if (this.qualityChosen) this.chooseQuality();
    this.governResolution(dt);

    // 1. time & universe
    this.clock.tick(dt);
    if (this.playUntil !== null && !this.clock.paused && this.clock.ms >= this.playUntil) {
      if (this.clock.rate === ECLIPSE_RATE) {
        this.clock.setMs(this.playUntil);
        this.clock.paused = true;
      } else this.playUntil = null;
    }
    this.universe.update(this.clock.astro);
    // Navigation below converts this frame's positions into the anchor frame:
    // the cached anchor origin must already be this frame's (Earth moves
    // ~3 km per frame, which matters next to a spacecraft).
    this.camera.updateDerived(this.universe);
    this.starsLayer.setEpoch(this.clock.years);
    this.starsLayer.setColorMode(useStore.getState().starColorMode);
    this.constellationsLayer.setEpoch(this.clock.years);
    this.followStar();
    this.followCraft();

    // 2. navigation (anchor frame)
    this.nav.terrainHeight = this.earthLayer.terrainHeight;
    if (this.intro) {
      // Real time: the fall keeps its length even when frames are slow.
      if (!this.intro.update(Math.min(rawDt, 0.5))) this.intro = null;
    } else if (this.flight.active) {
      this.flight.update(dt);
    } else if (this.mode === 'streetview') {
      this.streetView.update(dt);
    } else if (this.mode === 'free') {
      this.free.update(dt, this.input.keys);
    } else {
      this.orbit.update(dt, this.input.keys);
    }

    // 3. re-anchor if needed (preserves absolute pose)
    const anchor = this.camera.chooseAnchor(this.universe);
    this.camera.setAnchor(this.universe, anchor);
    this.camera.updateDerived(this.universe);

    // 4. layers
    this.updateEclipse();
    const ctx = this.frameContext(dt);
    this.solarLayer.earthGlobe.cloudOpacity = this.earthLayer.tiles.hasVisibleTiles
      ? 1 - this.earthLayer.tilesWeight
      : 1;
    const overlays = useStore.getState().overlays;
    this.earthOverlay.showBorders = overlays.borders;
    this.constellationsLayer.showLines = overlays.constellationLines;
    this.constellationsLayer.showBoundaries = overlays.constellationBoundaries;
    this.gridLayer.show.equatorial = overlays.equatorialGrid;
    this.gridLayer.show.ecliptic = overlays.eclipticGrid;
    this.gridLayer.show.galactic = overlays.galacticGrid;
    this.spacecraftLayer.showCraft = overlays.spacecraft;
    this.spacecraftLayer.showPaths = overlays.spacecraftPaths;
    this.spacecraftLayer.focusId = this.craftFocusId();
    this.constellationsLayer.starFade = this.starsLayer.active ? this.starsLayer.fade : 0;
    this.applyLighting(overlays.realisticLighting, ctx.skyBrightness);
    this.updateBoost(overlays.relativity, dt);
    this.maybeLoadCosmos();
    this.updateExoSystem(dt);
    const closeStar = this.closeupStar();
    this.closeupLayer.setFocus(closeStar?.star ?? null);
    for (const l of this.layers) l.update(ctx);
    // Once the star shows as a disc, its catalogue point steps aside.
    const ci = closeStar?.target?.star?.catalogIndex;
    this.starsLayer.setHiddenStar(ci !== undefined && this.closeupLayer.radiusPx > 1.5 ? ci : -1);
    // A fully faded-in Street View panorama hides everything else.
    if (this.streetView.opaque) for (const l of this.layers) if (l !== this.earthOverlay) l.active = false;
    this.probePlaceGround(dt);
    this.postfx.setSkyBrightness(ctx.skyBrightness);
    this.updateFlare(ctx, dt);
    this.solarLayer.earthGlobe.renderLut(this.renderer);
    this.postfx.render(dt);

    this.updateLabels(ctx.skyBrightness);
    this.setVeil(this.flight.veil);

    // 5. telemetry
    this.measureSpeed(dt);
    this.fpsAccum.frames++;
    this.fpsAccum.time += dt;
    this.telemetryTimer += dt;
    if (this.telemetryTimer >= TELEMETRY_INTERVAL) {
      this.telemetryTimer = 0;
      this.publishTelemetry();
    }
  };

  /** Largest glare radius (CSS px) the GPU's point-size limit allows (the Sun's is 1.4 times larger). */
  private maxGlare(): number {
    this.maxPointSize ??= (() => {
      const gl = this.renderer.getContext();
      return (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1];
    })();
    return this.maxPointSize / 2 / 1.4 / this.pixelRatio;
  }

  /** Lens flare: from the Sun if it is on screen, else from the brightest star when it is dazzling. */
  private updateFlare(ctx: FrameContext, dt: number): void {
    const f = this.flare;
    const place = (view: Vector3): number => {
      if (VIEW_BOOST.value.lengthSq() > 0) aberrate(_flareDir.copy(view), VIEW_BOOST.value, view);
      if (view.z > -0.05) return 0;
      const t = Math.tan((ctx.fovY * Math.PI) / 360);
      const x = view.x / -view.z / (t * ctx.aspect);
      const y = view.y / -view.z / t;
      f.next.x = x * 0.5 + 0.5;
      f.next.y = y * 0.5 + 0.5;
      return Math.min(1, Math.max(0, (1 - Math.max(Math.abs(x), Math.abs(y))) * 8));
    };
    let strength = 0;
    let id = '';
    if (ctx.glare > 0 && ctx.quality.lensFlare) {
      const sun = this.solarLayer.sunGlare;
      if (this.solarLayer.active && sun.strength > 0) {
        const k = place(
          _flareView.copy(sun.direction).applyQuaternion(_flareQ.copy(ctx.camera.quatEcl).invert()),
        );
        strength = k * sun.strength * Math.min(1, Math.max(0, (-6 - sun.magnitude) / 14));
        f.next.color.setRGB(1, 0.95, 0.88);
        f.next.threshold = 8;
        id = 'sun';
      }
      if (strength < 0.01) {
        const mag = this.starsLayer.brightestStar(_flareView, f.next.color);
        if (mag !== null && mag < -1) {
          strength =
            place(_flareView.applyQuaternion(_flareQ.copy(ctx.camera.quatGal).invert())) *
            Math.min(0.7, (-1 - mag) / 14);
          f.next.threshold = 1.5;
          id = 'star';
        }
      }
    }
    // Ease in and out, so nothing pops when the source changes.
    const same = id === f.id || f.strength < 0.01;
    if (same && id) f.id = id;
    f.strength += ((same ? strength : 0) - f.strength) * (1 - Math.exp(-10 * dt));
    if (f.strength < 0.003 || !same) {
      this.postfx.setFlare(null);
      if (!same) f.strength = 0;
      return;
    }
    this.postfx.setFlare({ ...f.next, strength: f.strength });
  }

  /** Eases the velocity the view is drawn for (β in view axes) toward the free-flight velocity. */
  private updateBoost(enabled: boolean, dt: number): void {
    const v = this.free.velocity;
    const speed = enabled && this.mode === 'free' ? v.length() : 0;
    const beta = viewBeta(speed);
    const target = _boost.set(0, 0, 0);
    // Below 0.5 % of c nothing would show.
    if (beta > 0.005) target.copy(v).multiplyScalar(beta / speed);
    const b = VIEW_BOOST.value;
    b.lerp(target, 1 - Math.exp(-5 * dt));
    if (target.lengthSq() === 0 && b.lengthSq() < 1e-5) b.set(0, 0, 0);
    this.postfx.doppler.configure(this.camera.fovY, this.width / this.height);
  }

  /**
   * Night lighting. Default (Google-Earth-like): the night globe gets moonlight
   * ambient and brighter city lights, 3D tiles keep their baked-in daylight
   * with a mild night tint near the ground, and auto-exposure brightens dark
   * views (but never empty space). "Realistic lighting": true darkness, fixed
   * exposure.
   */
  private applyLighting(realistic: boolean, skyBrightness: number): void {
    if (realistic !== this.lastRealistic) {
      this.solarLayer.earthGlobe.setNightLighting(realistic);
      this.lastRealistic = realistic;
    }
    const earth = this.universe.get('earth');
    const alt = Math.max(this.camera.relativeTo(this.universe, earth, _skyRel).length() - earth.radius, 1);
    const la = Math.log10(alt);
    if (realistic) setTileNightFloor(0.012, 0.016, 0.03);
    else {
      // ≈ 75 % (bluish) at street level → 28 % from ~150 km up.
      const k = 0.75 - 0.47 * smoothstep(Math.log10(2_000), Math.log10(150_000), la);
      setTileNightFloor(0.82 * k, 0.88 * k, 1.08 * k);
    }
    // Light left in the Moon's umbra: a readable dusk at street level, near black from orbit.
    const dusk = 0.16 - 0.125 * smoothstep(Math.log10(5_000), Math.log10(150_000), la);
    setTileShadows(this.earthShadows, realistic ? 0.015 : dusk);
    this.solarLayer.earthGlobe.setEclipseFloor(realistic ? 0.015 : dusk);
    this.postfx.autoExposure = !realistic;
    // How much of what we see is night: the sun's elevation under the camera
    // near the ground, the unlit share of the visible disc from orbit. The
    // meter can only lift exposure within that allowance (up to 2×), so daylit
    // views stay at exactly 1 and deep space is never boosted.
    const sunEcef = _skyCorner.copy(earth.position).negate().normalize().applyMatrix3(earth.inverseRotation);
    const sinElev = _labelDir.copy(this.camera.ecef).normalize().dot(sunEcef);
    const localNight = 1 - smoothstep(-0.12, 0.08, sinElev) * smoothstep(0, 0.3, this.sunlight);
    const discNight = (1 - sinElev) / 2;
    const w = smoothstep(Math.log10(5e5), Math.log10(5e6), la);
    const night = (localNight * (1 - w) + discNight * w) * (1 - 0.8 * Math.min(1, skyBrightness / 0.3));
    const nearEarth = 1 - smoothstep(Math.log10(2e7), Math.log10(3e8), la);
    this.postfx.exposureRange.max = 1 + nearEarth * night;
    this.postfx.exposureRange.min = 1;
  }

  /**
   * The observable universe loads on demand: survey galaxies and the
   * procedural web once we leave the Local Volume, the CMB map further out.
   */
  private maybeLoadCosmos(): void {
    const dLy = _skyRel.copy(this.camera.galactic).sub(SUN_GALACTIC_LY).length();
    if (this.cosmosState === 'idle' && dLy > 1e7) {
      this.cosmosState = 'loading';
      void (async () => {
        const [twoMrs, sdss] = await Promise.all([
          loadSurvey('cosmos-2mrs', '2MASS Redshift Survey (2MRS)'),
          loadSurvey('cosmos-sdss', 'SDSS galaxy sample'),
        ]);
        this.cosmosLayer.setPoints('twoMrs', twoMrs);
        const tier = this.quality.tier;
        // Phones and low tiers: every second SDSS galaxy is plenty.
        const thin = (a: Float32Array | null) => {
          if (!a || (tier !== 'low' && !IS_MOBILE)) return a;
          const out = new Float32Array(Math.floor(a.length / 8) * 4);
          for (let i = 0; i < out.length / 4; i++) out.set(a.subarray(i * 8, i * 8 + 4), i * 4);
          return out;
        };
        this.cosmosLayer.setPoints('sdss', thin(sdss));
        const counts = { high: [220_000, 200_000], medium: [150_000, 130_000], low: [90_000, 70_000] }[tier];
        try {
          const web = await generateWeb({
            seed: 20_260_101,
            nearCount: counts[0],
            farCount: counts[1],
            haveNearSurvey: twoMrs !== null,
          });
          this.cosmosLayer.setPoints('near', web.near);
          this.cosmosLayer.setPoints('far', web.far);
        } catch (e) {
          console.warn('[starfall] cosmic web generation failed', e);
        }
        this.cosmosState = 'ready';
      })();
    }
    if (this.cmbState === 'idle' && dLy > 2e9) {
      this.cmbState = 'loading';
      loadTexture('sky/cmb.jpg')
        .then((t) => this.cosmosLayer.setCmbMap(t))
        .catch(() =>
          console.warn(
            '[starfall] Planck CMB map (textures/sky/cmb.jpg) not found — drawing a procedural CMB. Run `npm run data` to download it.',
          ),
        )
        .finally(() => (this.cmbState = 'done'));
    }
  }

  /** Cached target + derived close-up / navigation records for an id. */
  private focusEntry(id: string) {
    const key = `${id}|${this.extragalacticLayer.galaxies.length}|${this.stars?.count ?? 0}`;
    let e = this.focusCache.get(key);
    if (e) return e;
    if (this.focusCache.size > 32) this.focusCache.clear();
    const t = this.targets.resolve(id);
    e = { target: t, deep: t ? this.deepFocusOf(t) : null, star: null };
    if (t?.star && t.distanceKnown !== false) {
      e.star = { id: t.id, position: (o) => t.position(o), radius: t.radius, teff: t.star.teff };
    }
    this.focusCache.set(key, e);
    return e;
  }

  /** How close navigation may approach a deep-sky target (null: not a deep-sky target). */
  private deepFocusOf(t: Target): DeepFocus | null {
    if (t.distanceKnown === false || t.id === 'galaxy:milky-way') return null;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const engine = this;
    let minDist: () => number;
    if (t.star)
      minDist = () => t.radius * 4; // three radii above the photosphere
    else if (t.kind === 'galaxy') {
      // Stop when the galaxy fills the view (its shorter side).
      minDist = () => {
        const half = Math.tan(((engine.camera.fovY / 2) * Math.PI) / 180);
        return t.radius / (half * Math.min(1, engine.width / Math.max(engine.height, 1)));
      };
    } else if (t.kind === 'object' || t.kind === 'sky') minDist = () => Math.max(t.radius * 1.2, 1e9);
    else if (t.kind === 'smallbody') minDist = () => Math.max(t.radius * 4, 2e6);
    else if (t.kind === 'exoplanet') minDist = () => t.radius * 2.2;
    else if (t.kind === 'spacecraft') minDist = () => t.radius * 1.4;
    else return null;
    return {
      id: t.id,
      position: (o) => t.position(o),
      radius: t.radius,
      get minDist() {
        return minDist();
      },
    };
  }

  /** The deep-sky object navigation centres on: the selection, else the galaxy we are inside. */
  private deepFocus(): DeepFocus | null {
    const sel = useStore.getState().selection;
    const f = sel ? this.focusEntry(sel).deep : null;
    if (f) return f;
    const ex = this.extragalacticLayer;
    if (ex.closeupIndex >= 0 && ex.closeupWeight > 0.02)
      return this.focusEntry(`galaxy:${ex.closeupIndex}`).deep;
    return null;
  }

  /** Star shown in 3D close-up: the flight's destination, else the selection. */
  private followed: { id: string; pos: Vector3 } | null = null;

  /**
   * Stars move with time; near one (within half a light-year of the star you
   * flew to or selected), the camera rides along with it so it stays in view
   * while the rest of the sky drifts past.
   */
  private followStar(): void {
    const t = this.closeupStar()?.target;
    if (!t?.star) {
      this.followed = null;
      return;
    }
    const pos = t.position(new Vector3());
    const prev = this.followed?.id === t.id ? this.followed.pos : null;
    this.followed = { id: t.id, pos };
    const a = this.camera.anchor;
    if (!prev || a.body !== 'sun' || a.rotating) return;
    // Near where the star was last frame (a time jump can move it far in one step).
    if (this.camera.position.distanceTo(prev) > 0.5 * METERS_PER_LY) return;
    this.camera.position.add(pos.sub(prev));
    this.followed.pos = t.position(new Vector3());
  }

  /** The spacecraft being flown to, else the selected one. */
  private craftFocusId(): SpacecraftId | null {
    const id = (this.flight.active ? this.flight.target?.id : null) ?? useStore.getState().selection;
    return id?.startsWith('craft:') && spacecraftInfo(id.slice(6)) ? (id.slice(6) as SpacecraftId) : null;
  }

  /**
   * Spacecraft move fast (the ISS at 7.7 km/s): once you are near the one
   * you selected or flew to, the camera rides along with it, keeping its
   * offset in the current anchor frame (Earth or the Sun), like followStar.
   */
  private followCraft(): void {
    // Tracked during flights too (the flight itself aims at the moving craft), so
    // the first frame after arrival already knows where the craft was a frame ago.
    const id = this.craftFocusId();
    const earth = this.universe.get('earth');
    if (!id || !this.spacecraftLayer.ephemeris.position(id, this.clock.astro, earth, _craftPos)) {
      this.craftFollow = null;
      return;
    }
    const a = this.camera.anchor;
    const body = this.universe.get(a.body);
    const rel = _craftPos.sub(body.position);
    if (a.rotating) rel.applyMatrix3(body.inverseRotation);
    const key = `${a.body}/${a.rotating}`;
    const prev = this.craftFollow;
    if (
      !this.flight.active &&
      prev &&
      prev.id === id &&
      prev.anchor === key &&
      this.camera.position.distanceTo(prev.rel) < CRAFT_FOLLOW_RANGE
    )
      this.camera.position.add(_markerPos.copy(rel).sub(prev.rel));
    this.craftFollow = { id, rel: rel.clone(), anchor: key };
  }

  private closeupStar() {
    const fid = this.flight.active ? this.flight.target?.id : undefined;
    const f = fid ? this.focusEntry(fid) : null;
    if (f?.star) return f;
    const sel = useStore.getState().selection;
    const s = sel ? this.focusEntry(sel) : null;
    if (s?.star) return s;
    // An exoplanet (or its system) in view: its star, even when it is too faint for the catalogue.
    const host = this.exoplanetLayer.system;
    if (host && this.exoplanetLayer.active) {
      const h = this.focusEntry(exoHostId(host));
      if (h.star) return h;
    }
    return null;
  }

  /** The exoplanet system to draw: the selected / flown-to one, else the nearest within reach. */
  private updateExoSystem(dt: number): void {
    const cat = this.exoplanets;
    if (!cat) return;
    const hostOf = (id: string | null | undefined) => {
      if (!id?.startsWith('exo:')) return null;
      const t = this.focusEntry(id).target;
      const hid = t?.host ?? t?.id;
      return hid ? this.targets.exoHost(hid.slice(4)) : null;
    };
    let host =
      hostOf(this.flight.active ? this.flight.target?.id : null) ?? hostOf(useStore.getState().selection);
    if (!host) {
      this.exoTimer -= dt;
      if (this.exoTimer <= 0) {
        this.exoTimer = 0.5;
        this.exoNearest = null;
        // Only systems the camera is plausibly near: far from the Sun, or a close neighbour.
        let best = Infinity;
        const cam = this.camera.helio;
        for (const h of cat.hosts) {
          const reach =
            ExoplanetLayer.reachAU(Math.max(...h.p.map((p) => semiMajorAxisAU(p, h) ?? 0))) * METERS_PER_AU;
          const d = this.targets.exoHostPosition(h, _exoPos).distanceTo(cam);
          if (d < reach && d < best) {
            best = d;
            this.exoNearest = h;
          }
        }
      }
      host = this.exoNearest;
    }
    this.exoplanetLayer.setSystem(host);
    if (host) this.exoplanetLayer.setHostPosition(this.targets.exoHostPosition(host, _exoPos));
  }

  /** Selects an object by id (opens the info panel). */
  select(id: string | null): void {
    this.labels.selectedId = id;
    this.solarLayer.smallBodies.selectedId = id;
    useStore.getState().setSelection(id);
  }

  /**
   * While flying to a place, refine its ground height from the 3D tiles as they
   * load (searched addresses would otherwise be framed from the ellipsoid).
   */
  private probePlaceGround(dt: number): void {
    const place = this.flight.active ? this.flight.target?.place : undefined;
    if (!place || place.exactCamera || !this.earthLayer.active) return;
    this.groundProbeTimer -= dt;
    if (this.groundProbeTimer > 0) return;
    this.groundProbeTimer = 0.25;
    const h = this.earthLayer.groundHeightAt(place.lat, place.lon);
    if (h === null) return;
    const g = place.ground ?? 0;
    // Ease toward the measurement so the camera path stays smooth.
    place.ground = g + (h - g) * 0.5;
  }

  /** Adds an asteroid/comet from JPL SBDB (orbit line + marker); returns its target id. */
  addSmallBody(body: SmallBody): string {
    const t = smallBodyTarget(body, this.universe);
    this.targets.register(t);
    this.solarLayer.smallBodies.add(t.id, body.elements, body.kind === 'comet');
    this.markers.set(t.id, 'smallbody');
    return t.id;
  }

  /**
   * Adds an object resolved by CDS Sesame. Reuses the catalogue entry when it
   * is the same object (so it keeps its 3D rendering); galaxies with a redshift
   * distance join the extragalactic layer; anything else gets a marker.
   */
  addSkyObject(r: SesameResult, query: string): string {
    const dist = estimateDistance(r);
    const match = this.matchCatalogue(r, dist?.meters ?? null);
    if (match) return match;
    if (dist && r.category === 'galaxy') {
      const distMly = dist.meters / METERS_PER_LY / 1e6;
      const t = skyTarget(r, query, dist);
      const absMag =
        r.vmag !== undefined ? r.vmag - 5 * Math.log10(dist.meters / METERS_PER_LY / 3.2616 / 10) : -20;
      const i = this.extragalacticLayer.addGalaxy({
        name: t.name,
        ra: r.ra,
        dec: r.dec,
        distMly,
        type: mapMorphology(r.morph),
        diamKly: galaxyDiameterKly(r.vmag, dist.meters),
        pa: 0,
        ba: 0.7,
        mv: absMag,
        wiki: t.wiki ?? t.name,
        group: 'Search result',
        aliases: [r.id, ...r.aliases].filter((a) => a !== t.name).slice(0, 5),
      });
      return `galaxy:${i}`;
    }
    const t = skyTarget(r, query, dist);
    this.targets.register(t);
    this.markers.set(t.id, 'marker');
    return t.id;
  }

  /** Adds a bare RA/Dec direction as a target. */
  addSkyDirection(ra: number, dec: number): string {
    const t = directionTarget(ra, dec);
    this.targets.register(t);
    this.markers.set(t.id, 'marker');
    return t.id;
  }

  /** Same object already in the bundled catalogues (position match, distance sanity check)? */
  private matchCatalogue(r: SesameResult, meters: number | null): string | null {
    const sep = (ra: number, dec: number) => {
      const a = raDecToEquatorial(r.ra, r.dec, 1);
      const b = raDecToEquatorial(ra, dec, 1);
      return (Math.acos(Math.min(1, a.dot(b))) * 180) / Math.PI;
    };
    const ly = meters !== null ? meters / METERS_PER_LY : null;
    const close = (catLy: number) => ly === null || (catLy / ly > 0.6 && catLy / ly < 1.7);
    if (r.category === 'galaxy' || r.category === 'other') {
      const gal = this.extragalacticLayer.galaxies;
      for (let i = 0; i < gal.length; i++) {
        const g = gal[i];
        if (!g.self && sep(g.ra, g.dec) < 0.05 && close(g.distMly * 1e6)) return `galaxy:${i}`;
      }
    }
    if (r.category !== 'galaxy' && r.category !== 'quasar') {
      const objs = this.galaxyLayer.objects;
      for (let i = 0; i < objs.length; i++) {
        const o = objs[i];
        if (sep(o.ra, o.dec) < 0.12 && close(o.distLy)) return `object:${i}`;
      }
    }
    const cat = this.stars;
    if (cat && (r.category === 'star' || r.category === 'other')) {
      const g = raDecToEquatorial(r.ra, r.dec, 1).applyMatrix3(EQJ_TO_GAL);
      const cosMax = Math.cos((30 / 3600) * (Math.PI / 180));
      const pos = cat.positions;
      for (let i = 1; i < cat.count; i++) {
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        const d = Math.hypot(x, y, z);
        if (d > 0 && (x * g.x + y * g.y + z * g.z) / d > cosMax && close(d)) return `star:${i}`;
      }
    }
    return null;
  }

  /** Heading (deg from north) and pitch (deg) relative to the nearest body's horizon. */
  headingPitch(): { heading: number; pitch: number } {
    const cam = this.camera;
    const nearest = this.nav.focusBody();
    const up = this.nav.upAt(nearest.body, cam.position, new Vector3());
    const north = this.nav.northAxis(nearest.body, new Vector3());
    const fwd = cam.forward(new Vector3());
    const pitch = (Math.asin(Math.max(-1, Math.min(1, fwd.dot(up)))) * 180) / Math.PI;
    const east = new Vector3().crossVectors(north, up).normalize();
    const northH = new Vector3().crossVectors(up, east).normalize();
    // Use camera up when looking straight down
    const hdgVec = Math.abs(pitch) > 80 ? cam.up(new Vector3()) : fwd;
    const heading = ((Math.atan2(hdgVec.dot(east), hdgVec.dot(northH)) * 180) / Math.PI + 360) % 360;
    return { heading, pitch };
  }

  /** The current view as a shareable deep-link state. */
  currentView(): ViewState {
    const cam = this.camera;
    const earth = this.universe.get('earth');
    const selection = useStore.getState().selection;
    const target =
      selection && !selection.startsWith('place:') && !selection.startsWith('view:') ? selection : undefined;
    // Near a spacecraft the link follows the craft (it moves), not a place over the Earth.
    const craftId = target?.startsWith('craft:') ? (target.slice(6) as SpacecraftId) : null;
    const nearCraft =
      craftId !== null &&
      !!this.spacecraftLayer.state(craftId)?.available &&
      this.spacecraftLayer.state(craftId)!.distance < CRAFT_FOLLOW_RANGE;
    if (
      !nearCraft &&
      cam.relativeTo(this.universe, earth, new Vector3()).length() < earth.radius + 40_000_000
    ) {
      const g = ecefToGeodetic(cam.ecef);
      const { heading, pitch } = this.headingPitch();
      return { frame: 'earth', lat: g.lat, lon: g.lon, alt: Math.max(1, g.height), heading, pitch, target };
    }
    // Space: relative to the selection, else the nearest body, the Milky Way or the nearest galaxy.
    let refId = target ?? null;
    let ref = refId ? this.targets.resolve(refId) : null;
    if (!ref) {
      const sunDist = cam.helio.length();
      if (sunDist > 5e8 * METERS_PER_LY) refId = OBSERVABLE.id;
      else if (sunDist < 2 * METERS_PER_LY) refId = `body:${this.nav.focusBody().body.id}`;
      else if (cam.galactic.length() < 200_000) refId = 'galaxy:milky-way';
      else {
        const gal = this.extragalacticLayer.galaxies;
        const camMly = cam.extragalactic;
        let best = 0;
        let bestD = Infinity;
        for (let i = 0; i < gal.length; i++) {
          const d = gal[i].position ? gal[i].position!.distanceTo(camMly) : Infinity;
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
        refId = gal[best]?.self ? 'galaxy:milky-way' : `galaxy:${best}`;
      }
      ref = this.targets.resolve(refId);
    }
    if (!ref || !refId) return { frame: 'space', slug: 'sun', distance: cam.helio.length() || 1 };
    const rel = cam.helio.clone().sub(ref.position(new Vector3()));
    const sph = cartesianToSpherical(rel);
    const slug = slugify(ref.name);
    const bySlug = this.targets.findBySlug(slug, false);
    return {
      frame: 'space',
      slug,
      distance: Math.max(sph.r, 1),
      view: { lon: sph.lon, lat: sph.lat },
      // Catalogue objects are found by slug; only run-time targets need their id in the link.
      target: bySlug === refId ? undefined : refId,
    };
  }

  /** Starts a cinematic flight to a target id or target. Returns false if unknown. */
  flyTo(idOrTarget: string | Target, opts: { duration?: number; onArrive?: () => void } = {}): boolean {
    let target = typeof idOrTarget === 'string' ? this.targets.resolve(idOrTarget) : idOrTarget;
    if (!target) return false;
    // Spacecraft are wide for their size: on a portrait screen, back off so the whole craft fits across.
    const aspect = this.width / Math.max(this.height, 1);
    if (typeof idOrTarget === 'string' && target.kind === 'spacecraft' && aspect < 1)
      target = { ...target, viewDistance: target.viewDistance / Math.max(aspect, 0.45) };
    if (this.mode === 'free') this.setMode('orbit');
    this.orbit.stop();
    this.free.stop();
    this.flight.start(target, {
      ...opts,
      onArrive: () => {
        useStore.getState().setFlying(null);
        opts.onArrive?.();
      },
    });
    useStore.getState().setFlying(target.name);
    return true;
  }

  cancelFlight(): void {
    this.flight.cancel();
    useStore.getState().setFlying(null);
  }

  setMode(mode: NavMode): void {
    if (mode === this.mode) return;
    if (this.mode === 'streetview') {
      this.streetView.exit(); // leaves through leaveStreetViewMode()
      return;
    }
    this.mode = mode;
    this.orbit.stop();
    this.free.stop();
    this.free.enabled = mode === 'free';
    this.input.handler = mode === 'free' ? this.free : this.orbit;
    if (mode !== 'free' && document.pointerLockElement) document.exitPointerLock();
    useStore.getState().setMode(mode);
  }

  /** Street View takes over input (look around) and hides labels. */
  enterStreetViewMode(): void {
    this.orbit.stop();
    this.free.stop();
    this.free.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this.mode = 'streetview';
    this.input.handler = this.streetView;
    this.labels.visible = false;
    useStore.getState().setMode('streetview');
  }

  leaveStreetViewMode(): void {
    this.mode = 'orbit';
    this.input.handler = this.orbit;
    this.labels.visible = true;
    useStore.getState().setMode('orbit');
  }

  /** Lat/lon of the ground at the centre of the view (within 30 km), if any. */
  viewCentreOnEarth(): { lat: number; lon: number } | null {
    return this.groundAt(this.width / 2, this.height / 2);
  }

  /** Lat/lon of the ground under a screen point when the camera is below 40 km, else null. */
  groundAt(x: number, y: number): { lat: number; lon: number } | null {
    const v = this.currentView();
    if (v.frame !== 'earth' || v.alt > 40_000) return null;
    const hit = this.nav.pickScreen(x, y);
    if (!hit || hit.body.id !== 'earth' || hit.distance > 60_000) return null;
    const toEcef = this.camera.bodyRotationInAnchor(this.universe, hit.body).transpose();
    const centre = this.camera.bodyInAnchor(this.universe, hit.body, new Vector3());
    const g = ecefToGeodetic(hit.point.clone().sub(centre).applyMatrix3(toEcef));
    return { lat: g.lat, lon: g.lon };
  }

  /** Tap: select + fly to labelled objects/bodies; double-tap on Earth flies closer to that spot. */
  private handleTap(x: number, y: number, double: boolean): void {
    const labelId = this.labels.hitTest(x, y);
    const earthLabel = labelId?.startsWith('earth:') ? this.earthLabels.lookup(labelId) : null;
    if (earthLabel) {
      const kinds: Record<string, PlaceKind> = {
        country: 'country',
        state: 'region',
        city: 'city',
        locality: 'neighbourhood',
        street: 'street',
      };
      const kind = kinds[earthLabel.kind] ?? 'place';
      const f = placeFraming(kind);
      const id = `place:${placeSpec({ lat: earthLabel.lat, lon: earthLabel.lon, alt: f.distance, heading: 0, pitch: f.pitch }, earthLabel.name)}`;
      const t = this.targets.resolve(id);
      if (t) {
        t.type =
          earthLabel.kind === 'locality'
            ? 'Neighbourhood'
            : earthLabel.kind[0].toUpperCase() + earthLabel.kind.slice(1);
        if (earthLabel.kind === 'street' || earthLabel.kind === 'locality')
          t.note = 'Name from OpenStreetMap';
        this.targets.register(t);
        this.select(id);
        this.flyTo(id);
      }
      return;
    }
    if (labelId) {
      this.select(labelId);
      this.flyTo(labelId);
      return;
    }
    const hit = this.nav.pickScreen(x, y);
    if (!hit) {
      // The CMB shell: the observable universe's info.
      if (this.cosmosLayer.shellOpacity > 0.15) {
        const dir = this.nav.rayFromScreen(x, y).applyMatrix3(ECL_TO_GAL);
        const o = this.cosmosLayer.camGly;
        const R = CMB_RADIUS_LY / 1e9;
        const b = o.dot(dir);
        if (b * b - (o.lengthSq() - R * R) >= 0) {
          this.select(OBSERVABLE.id);
          return;
        }
      }
      if (!double) this.select(null);
      return;
    }
    if (hit.body.id === 'earth') {
      const toEcef = this.camera.bodyRotationInAnchor(this.universe, hit.body).transpose();
      const centre = this.camera.bodyInAnchor(this.universe, hit.body, new Vector3());
      const ecef = hit.point.clone().sub(centre).applyMatrix3(toEcef);
      const g = ecefToGeodetic(ecef);
      if (double) {
        const alt = Math.max(this.nav.altitudeAbove(hit.body) / 5, 400);
        this.flyTo(
          `place:${placeSpec({ lat: g.lat, lon: g.lon, alt, heading: 0, pitch: alt > 50_000 ? -90 : -45 })}`,
        );
      } else {
        this.select(`place:${placeSpec({ lat: g.lat, lon: g.lon, alt: 1500 })}`);
      }
      return;
    }
    // Other bodies: select, and fly on tap
    this.select(`body:${hit.body.id}`);
    this.flyTo(`body:${hit.body.id}`);
  }

  private onKey(e: KeyboardEvent): void {
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (e.code === 'KeyP' && plain) {
      this.streetView.toggle();
      return;
    }
    if (this.mode === 'streetview') {
      if (e.code === 'Escape') this.streetView.exit();
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') this.streetView.step(0);
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.streetView.step(180);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.streetView.turn(-20);
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.streetView.turn(20);
      return;
    }
    if (e.code === 'KeyF' && plain) this.setMode(this.mode === 'free' ? 'orbit' : 'free');
    else if (e.code === 'Escape') {
      if (this.flight.active) this.cancelFlight();
      else if (this.mode === 'free') this.setMode('orbit');
      else this.select(null);
    }
  }

  private candidate(i: number): LabelCandidate {
    let c = this.labelPool[i];
    if (!c) {
      c = { id: '', text: '', kind: 'star', rel: new Vector3(), priority: 0, alpha: 0 };
      this.labelPool[i] = c;
    }
    c.offsetPx = 0;
    c.distance = Number.POSITIVE_INFINITY;
    c.along = undefined;
    c.surface = false;
    c.passive = false;
    c.color = undefined;
    return c;
  }

  /**
   * Bodies that can hide labels this frame: every resolved body, as an
   * ellipsoid in its own axes. Earth is inflated to the local terrain height so
   * the horizon at street level is the real one, not sea level.
   */
  private labelOccluders(): { centre: Vector3; inv: Matrix3; a: number; b: number; id: string }[] {
    const occ: { centre: Vector3; inv: Matrix3; a: number; b: number; id: string }[] = [];
    // The star in 3D close-up hides what lies behind its disc.
    const cf = this.closeupLayer.focus;
    if (cf && this.closeupLayer.active) {
      occ.push({
        id: cf.id,
        centre: cf.position(new Vector3()).sub(this.camera.helio),
        inv: IDENTITY3,
        a: cf.radius,
        b: cf.radius,
      });
    }
    // Planets of the exoplanet system in view.
    const exo = this.exoplanetLayer;
    if (exo.system && exo.active) {
      const host = exo.system;
      exo.planetPositions().forEach((pv, k) => {
        const p = host.p[k];
        if (!p) return;
        const r = pv.radiusAU * METERS_PER_AU;
        if ((r / Math.max(pv.rel.length() * METERS_PER_AU, 1)) * this.height < 1) return;
        occ.push({
          id: exoPlanetId(host, p),
          centre: pv.rel.clone().multiplyScalar(METERS_PER_AU),
          inv: IDENTITY3,
          a: r,
          b: r,
        });
      });
    }
    if (!this.solarLayer.active) return occ;
    for (const b of this.solarLayer.bodies) {
      if (b.radiusPx < 1) continue;
      const s = b.state;
      let lift = 0;
      if (s.id === 'earth') lift = Math.max(0, this.earthLayer.terrainHeight ?? 0);
      occ.push({
        id: s.id,
        centre: b.relKm.clone().multiplyScalar(METERS_PER_KM), // camera → body, ecliptic m
        inv: s.inverseRotation,
        a: s.radius + lift,
        b: s.polarRadius + lift,
      });
    }
    return occ;
  }

  /** True if a label direction (ecliptic) is below the horizon or behind a body. */
  private isOccluded(
    c: LabelCandidate,
    occ: { centre: Vector3; inv: Matrix3; a: number; b: number; id: string }[],
  ): boolean {
    if (occ.length === 0) return false;
    const dir = _labelDir.copy(c.rel).normalize();
    for (const o of occ) {
      if (c.id === `body:${o.id}` || c.id === o.id) continue;
      if (c.surface && o.id === 'earth') continue; // does its own horizon test
      const origin = _labelOrigin.copy(o.centre).negate().applyMatrix3(o.inv);
      const d = _labelDir2.copy(dir).applyMatrix3(o.inv);
      const t = intersectRayEllipsoid(origin, d, o.a, o.b);
      if (t >= 0 && t < (c.distance ?? Number.POSITIVE_INFINITY)) return true;
    }
    return false;
  }

  /** Gathers label candidates from bodies and named stars and updates the DOM overlay. */
  private updateLabels(skyBrightness: number): void {
    const out = this.labelCandidates;
    out.length = 0;
    let n = 0;
    // Space labels fade out as the daytime sky brightens (gone by sky ≈ 0.35).
    const daylightFade = 1 - smoothstep(0.08, 0.35, skyBrightness);
    const ppr = this.height / 2 / Math.tan(((this.camera.fovY / 2) * Math.PI) / 180);
    if (this.solarLayer.active) {
      for (const b of this.solarLayer.bodies) {
        const def = b.state.def;
        if (b.radiusPx > 260) continue; // too close: the HUD names it
        // Moons only once separated from their parent on screen
        if (def.kind === 'moon' && def.parent) {
          const p = this.solarLayer.byId.get(def.parent)!;
          const sep = b.relKm.angleTo(p.relKm) * ppr;
          if (sep < 18 + p.radiusPx) continue;
        }
        if (def.kind !== 'star' && b.distance > 2e14) continue; // beyond ~1300 AU only the Sun
        const c = this.candidate(n++);
        c.id = `body:${def.id}`;
        c.text = def.name;
        c.kind = (def.kind === 'star' ? 'sun' : def.kind) as LabelKind;
        c.rel.copy(b.relKm);
        c.priority = def.kind === 'star' ? -100 : def.kind === 'moon' ? -20 : -50;
        // The Sun and the Moon stay labelled in daylight; other bodies fade with the sky.
        const keep = def.id === 'sun' || def.id === 'moon';
        c.alpha = (def.kind === 'moon' ? 0.8 : 1) * (keep ? 1 : daylightFade);
        c.offsetPx = b.radiusPx;
        c.distance = b.distance;
        out.push(c);
      }
    }
    if (this.stars && this.starsLayer.active && daylightFade > 0.01) {
      const camSun = this.camera.galactic.clone().sub(SUN_GALACTIC_LY);
      const limit = 1.6 + Math.max(0, Math.log2(50 / this.camera.fovY)) * 1.5;
      const years = this.clock.years;
      for (const s of this.stars.names) {
        if (s.i === 0) continue;
        const rel = starPositionAt(this.stars, s.i, years).sub(camSun);
        const mag = apparentMagnitude(s.M, rel.length() * METERS_PER_LY);
        if (mag > limit) continue;
        const c = this.candidate(n++);
        c.id = `star:${s.i}`;
        c.text = s.n;
        c.kind = 'star';
        c.rel.copy(rel.applyMatrix3(GAL_TO_ECL));
        c.priority = mag;
        c.alpha = Math.min(1, (limit - mag) / 0.8) * this.starsLayer.fade * daylightFade;
        out.push(c);
      }
    }
    // Constellation names, centred on each figure as seen from the camera (they follow the moving stars).
    const cons = this.constellations;
    if (cons && this.stars && useStore.getState().overlays.constellationNames && daylightFade > 0.01) {
      const camSun = _labelOrigin.copy(this.camera.galactic).sub(SUN_GALACTIC_LY);
      const years = this.clock.years;
      const fade =
        (this.starsLayer.active ? this.starsLayer.fade : 0) *
        daylightFade *
        this.constellationsLayer.boundaryFade;
      for (let k = 0; k < cons.list.length && fade > 0.01; k++) {
        const idx = cons.stars[k];
        if (!idx.length) continue;
        const dir = _labelDir.set(0, 0, 0);
        for (const i of idx)
          dir.add(starPositionAt(this.stars, i, years, _labelDir2).sub(camSun).normalize());
        if (dir.lengthSq() < 1e-6) continue;
        const c = this.candidate(n++);
        c.id = `constellation:${cons.list[k].id}`;
        c.text = cons.list[k].name;
        c.kind = 'constellation';
        c.rel.copy(dir).applyMatrix3(GAL_TO_ECL);
        c.priority = -5;
        c.alpha = 0.75 * fade;
        c.passive = true;
        c.along = c.rel; // centred on the figure, horizontal
        out.push(c);
      }
    }
    // Coordinate grid labels: along their lines, in each grid's colour.
    for (const id of GRID_IDS) {
      const vis = this.gridLayer.visibility(id) * daylightFade;
      if (vis < 0.02) continue;
      for (const l of GRID_LABELS[id]) {
        const c = this.candidate(n++);
        c.id = l.id;
        c.text = l.text;
        c.kind = 'grid';
        c.rel.copy(l.dir);
        c.along = l.along;
        c.priority = l.name ? 9 : 10;
        c.alpha = Math.min(1, vis) * (l.name ? 0.85 : 0.7);
        c.passive = true;
        c.color = GRID_COLORS[id];
        out.push(c);
      }
    }
    // Exoplanets of the system in view; a selected system far away gets a marker.
    const exo = this.exoplanetLayer;
    if (exo.system && exo.active && exo.fade > 0.05) {
      const host = exo.system;
      const planets = exo.planetPositions();
      host.p.slice(0, planets.length).forEach((p, k) => {
        const pv = planets[k];
        if (pv.hidden) return;
        const rPx = (pv.radiusAU / Math.max(pv.rel.length(), 1e-30)) * ppr;
        if (rPx > 260) return; // fills the view: the info panel names it
        const c = this.candidate(n++);
        c.id = exoPlanetId(host, p);
        c.offsetPx = rPx;
        c.text = p.n;
        c.kind = 'exoplanet';
        c.rel.copy(pv.rel).multiplyScalar(METERS_PER_AU);
        c.priority = -40;
        c.alpha = exo.fade;
        c.distance = c.rel.length();
        out.push(c);
      });
      if (host.i < 0 || !this.stars?.names.some((s) => s.i === host.i)) {
        const c = this.candidate(n++);
        c.id = exoHostId(host);
        c.text = host.n;
        c.kind = 'star';
        c.rel.copy(this.targets.exoHostPosition(host, _exoPos)).sub(this.camera.helio);
        c.priority = -45;
        c.alpha = exo.fade;
        out.push(c);
      }
    } else {
      const sel = useStore.getState().selection;
      if (sel?.startsWith('exo:')) {
        const t = this.focusEntry(sel).target;
        if (t) {
          const c = this.candidate(n++);
          c.id = sel;
          c.text = t.host ? `${t.name}` : t.name;
          c.kind = 'marker';
          c.rel.copy(t.position(_exoPos)).sub(this.camera.helio);
          c.priority = -150;
          c.alpha = daylightFade;
          out.push(c);
        }
      }
    }
    // Spacecraft (icons are drawn by the layer; labels here).
    if (this.spacecraftLayer.active) {
      for (const cr of this.spacecraftLayer.crafts) {
        const st = cr.state;
        if (!st.available || st.visibility < 0.02 || st.radiusPx > 260) continue;
        const c = this.candidate(n++);
        c.id = `craft:${cr.info.id}`;
        c.text = cr.info.label;
        c.kind = 'spacecraft';
        c.rel.copy(st.rel);
        c.priority = -35;
        c.alpha = st.visibility;
        c.offsetPx = Math.max(9, st.radiusPx);
        c.distance = st.distance;
        c.color = CRAFT_COLORS[cr.info.id];
        out.push(c);
      }
    }
    // Galaxies (extragalactic frame, Mly)
    const ex = this.extragalacticLayer;
    const camMly = this.camera.extragalactic;
    for (let i = 0; i < ex.galaxies.length; i++) {
      const g = ex.galaxies[i];
      const rPx = ex.radiusPx[i];
      const mag = ex.apparentMag[i];
      if (g.self) {
        if (camMly.length() < 0.06) continue; // inside the Milky Way
      } else if (mag > 8.5 && rPx < 6) continue;
      if (rPx > this.height * 0.8 || ex.farFade < 0.05) continue;
      const c = this.candidate(n++);
      c.id = g.self ? 'galaxy:milky-way' : `galaxy:${i}`;
      c.text = g.name;
      c.kind = 'galaxy';
      c.rel.copy(g.position!).sub(camMly).applyMatrix3(GAL_TO_ECL);
      c.priority = Math.min(mag, 12 - Math.log2(rPx + 1) * 2) - 3;
      c.alpha = Math.min(1, Math.max(0.35, 1 - (mag - 6) / 4)) * daylightFade * ex.farFade;
      c.offsetPx = Math.min(rPx, 40);
      out.push(c);
    }
    // The largest structures, each at its own scale, and the edge of the observable universe.
    const cosmos = this.cosmosLayer;
    const dLy = cosmos.distance * 1e9;
    if (dLy > 3e6 && daylightFade > 0.01) {
      const camLy = _markerPos.copy(cosmos.camGly).multiplyScalar(1e9);
      for (const st of STRUCTURES) {
        const w =
          smoothstep(Math.log10(st.labelFrom), Math.log10(st.labelFrom * 1.6), Math.log10(dLy)) *
          (1 - smoothstep(Math.log10(st.labelTo / 1.6), Math.log10(st.labelTo), Math.log10(dLy)));
        if (w < 0.02) continue;
        const c = this.candidate(n++);
        c.id = st.id;
        c.text = st.name;
        c.kind = 'structure';
        c.rel.copy(structurePositionLy(st, _labelDir)).sub(camLy).applyMatrix3(GAL_TO_ECL);
        c.priority = -120;
        c.alpha = w;
        out.push(c);
      }
      // The rim: the observable universe's edge, then (further out) its name above it.
      if (dLy > 1.2e10) {
        const up = _labelDir2.set(0, 1, 0).applyQuaternion(this.camera.quatGal);
        const toC = _labelOrigin.copy(cosmos.camGly).negate().normalize();
        up.addScaledVector(toC, -up.dot(toC)).normalize();
        const edge = (text: string, id: string, k: number, w: number) => {
          if (w < 0.02) return;
          const c = this.candidate(n++);
          c.id = id;
          c.text = text;
          c.kind = 'structure';
          c.rel
            .copy(up)
            .multiplyScalar(OBSERVABLE_RADIUS_LY * k)
            .sub(camLy)
            .applyMatrix3(GAL_TO_ECL);
          c.priority = -130;
          c.alpha = w;
          out.push(c);
        };
        const L = Math.log10(dLy);
        edge(
          'Observable universe edge',
          OBSERVABLE.id,
          1,
          smoothstep(10.1, 10.4, L) * (1 - smoothstep(10.75, 10.95, L)),
        );
        edge('Observable Universe', OBSERVABLE.id, 1.12, smoothstep(10.65, 10.85, L));
      }
    }
    // Notable objects (galactic frame, ly)
    const gl = this.galaxyLayer;
    const camGal = this.camera.galactic;
    if (daylightFade > 0.01) {
      for (let i = 0; i < gl.objects.length; i++) {
        const o = gl.objects[i];
        const rel = o.position!.clone().sub(camGal);
        const d = rel.length();
        const ang = (Math.max(o.sizeLy, 1) / d) * ppr;
        if (d > 60_000 || (ang < 4 && d > 3_000)) continue;
        const c = this.candidate(n++);
        c.id = `object:${i}`;
        c.text = o.name;
        c.kind = o.kind === 'open-cluster' || o.kind === 'globular' ? 'cluster' : 'nebula';
        c.rel.copy(rel.applyMatrix3(GAL_TO_ECL));
        c.priority = 4 - Math.log2(ang + 1);
        c.alpha = 0.85 * daylightFade;
        c.offsetPx = Math.min(ang / 2, 30);
        out.push(c);
      }
    }
    // Search results: asteroids/comets, SIMBAD objects, sky coordinates
    for (const [id, kind] of this.markers) {
      const t = this.targets.resolve(id);
      if (!t) continue;
      const rel = t.position(_markerPos).sub(this.camera.helio);
      const d = rel.length();
      if (kind === 'smallbody' && d > 3e13) continue; // beyond ~200 AU the orbit is a speck
      const c = this.candidate(n++);
      c.id = id;
      c.text = t.name;
      c.kind = kind;
      c.rel.copy(rel);
      c.priority = -150;
      c.alpha = daylightFade;
      c.distance = t.distanceKnown === false ? Number.POSITIVE_INFINITY : d;
      out.push(c);
    }
    // "You are here" once the Solar System is a speck in the galaxy
    if (gl.distanceFromSun > 2_500) {
      const c = this.candidate(n);
      c.id = 'body:sun';
      c.text = 'You are here · Sun';
      c.kind = 'place';
      c.rel.copy(SUN_GALACTIC_LY).sub(camGal).applyMatrix3(GAL_TO_ECL);
      c.priority = -200;
      c.alpha = Math.min(1, gl.distanceFromSun / 10_000 + 0.3) * (1 - ex.milkyWayImpostor * 0.8);
      out.push(c);
    }
    // Earth: countries, provinces, cities, neighbourhoods and streets by altitude.
    const earth = this.universe.get('earth');
    const camEarth = this.camera.relativeTo(this.universe, earth, _labelOrigin).length();
    if (camEarth < earth.radius + 60_000_000) {
      const g = ecefToGeodetic(this.camera.ecef);
      this.earthLabels.gather(
        this.camera.ecef,
        g.lat,
        g.lon,
        g.height,
        earth.rotation,
        this.earthLayer.terrainHeight,
        useStore.getState().overlays,
        (e) => {
          const c = this.candidate(n++);
          c.id = e.id;
          c.text = e.text;
          c.kind = e.kind;
          c.rel.copy(e.rel);
          c.along = e.along;
          c.surface = true;
          c.priority = e.priority;
          c.alpha = e.alpha;
          c.distance = e.distance;
          out.push(c);
        },
      );
    } else this.earthLabels.osmVisible = false;
    // Hide anything below the horizon or behind a planet/moon.
    const occ = this.labelOccluders();
    let w = 0;
    for (const c of out) if (!this.isOccluded(c, occ)) out[w++] = c;
    out.length = w;
    this.labels.update(out, this.camera.quatEcl, this.width, this.height, this.camera.fovY);
  }

  private measureSpeed(dt: number): void {
    const nearest = this.nav.focusBody();
    // Ground speed in the body's rotating frame when Earth-fixed, else inertial.
    const rel = this.camera.relativeTo(this.universe, nearest.body, new Vector3());
    if (this.camera.anchor.rotating) rel.applyMatrix3(nearest.body.inverseRotation);
    if (this.prevRelBody === nearest.body.id && dt > 0) {
      const v = rel.distanceTo(this.prevRel) / dt;
      this.speed = this.speed * 0.8 + v * 0.2;
      if (!Number.isFinite(this.speed)) this.speed = 0;
    }
    this.prevRel.copy(rel);
    this.prevRelBody = nearest.body.id;
  }

  private publishTelemetry(): void {
    const cam = this.camera;
    const nearest = this.nav.focusBody();
    const earth = this.universe.get('earth');
    const distEarth = cam.relativeTo(this.universe, earth, new Vector3()).length();
    const distSun = cam.helio.length();
    const geo = distEarth < earth.radius * 30 ? ecefToGeodetic(cam.ecef) : null;
    let frame: string;
    if (cam.anchor.body === 'earth' && cam.anchor.rotating) frame = FRAME_LABELS.ecef;
    else if (cam.anchor.body === 'sun') frame = FRAME_LABELS.helio;
    else frame = FRAME_LABELS.inertial(this.universe.get(cam.anchor.body).def.name);

    const { heading, pitch } = this.headingPitch();

    const fps = this.fpsAccum.time > 0 ? this.fpsAccum.frames / this.fpsAccum.time : 0;
    this.fpsAccum = { frames: 0, time: 0 };
    useStore.getState().setTelemetry({
      altitude: nearest.altitude,
      nearestBody: nearest.body.def.name,
      frame,
      lat: geo?.lat ?? null,
      lon: geo?.lon ?? null,
      heading,
      pitch,
      speed: this.speed,
      starsVisible: this.starsLayer.active && !this.streetView.opaque,
      flightSpeed: this.mode === 'free' ? this.free.speed : 0,
      beta: VIEW_BOOST.value.length(),
      distanceFromEarth: distEarth,
      distanceFromSun: distSun,
      fps,
      layers: this.layered.drawnLayers,
      simTime: this.clock.ms,
    });
    const c = this.clock;
    useStore.getState().setTime({
      simTime: c.ms,
      rate: c.rate,
      paused: c.paused,
      solarHeld: c.solarHeld,
      solarTime: c.solarMs,
      atLimit: c.atLimit,
      realTime: Date.now(),
    });
    useStore.getState().setAttribution(this.earthLayer.attribution());
    useStore.getState().setOsmVisible(this.earthLabels.osmVisible);
    useStore
      .getState()
      .setStreetViewAvailable(
        this.streetView.available &&
          this.mode !== 'streetview' &&
          geo !== null &&
          geo.height < 40_000 &&
          nearest.body.id === 'earth',
      );
  }
}
