import { NoToneMapping, SRGBColorSpace, Vector3, WebGLRenderer } from 'three';
import { useStore } from '../state/store';
import { UniverseCamera } from './camera';
import type { FrameContext } from './FrameContext';
import { LayeredRenderer } from './LayeredRenderer';
import { QUALITY_PRESETS, type QualitySettings } from './quality';
import { SimClock } from './time';
import { Universe } from './Universe';
import { ecefToGeodetic, enuToEcefMatrix, geodeticToEcef } from './frames';
import { SolarSystemLayer } from '../layers/solar/SolarSystemLayer';
import { StarsLayer, proceduralStars } from '../layers/stars/StarsLayer';
import { loadStarCatalog, type StarCatalog } from '../data/stars';
import { ExtragalacticLayer } from '../layers/extragalactic/ExtragalacticLayer';
import { EarthLayer } from '../layers/earth/EarthLayer';
import { InputManager } from '../nav/InputManager';
import { NavWorld } from '../nav/NavWorld';
import { OrbitController } from '../nav/OrbitController';
import type { Layer } from './Layer';
import type { BodyId } from '../data/bodies';
import { LabelOverlay, type LabelCandidate, type LabelKind } from '../ui/labels/LabelOverlay';
import { GAL_TO_ECL, SUN_GALACTIC_LY } from './frames';
import { apparentMagnitude } from './photometry';
import { METERS_PER_LY } from './units';
import { PostFX } from './PostFX';
import { setMaxAnisotropy } from '../data/assets';

const TELEMETRY_INTERVAL = 0.1; // s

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
  quality: QualitySettings = QUALITY_PRESETS.high;

  readonly earthLayer: EarthLayer;
  readonly solarLayer: SolarSystemLayer;
  readonly starsLayer: StarsLayer;
  readonly extragalacticLayer: ExtragalacticLayer;

  stars: StarCatalog | null = null;
  readonly labels: LabelOverlay;
  private readonly labelCandidates: LabelCandidate[] = [];
  private readonly labelPool: LabelCandidate[] = [];
  private running = false;
  private lastTime = 0;
  private telemetryTimer = 0;
  private fpsAccum = { frames: 0, time: 0 };
  private prevRel = new Vector3();
  private prevRelBody = '';
  private speed = 0;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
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

    this.universe.update(this.clock.astro);

    // Layers, far → near
    this.extragalacticLayer = new ExtragalacticLayer();
    this.starsLayer = new StarsLayer();
    this.solarLayer = new SolarSystemLayer(
      this.universe,
      this.quality.sphereSegments,
      this.quality.atmosphereSteps,
      this.quality.tier === 'low' ? 4_000 : 12_000,
    );
    this.earthLayer = new EarthLayer(this.renderer, {
      googleKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY,
      imageryUrl: import.meta.env.VITE_IMAGERY_URL,
      imageryLevels: Number(import.meta.env.VITE_IMAGERY_LEVELS) || undefined,
      debugFixture: new URLSearchParams(location.search).has('debug'),
    });
    this.layered = new LayeredRenderer(this.renderer);
    for (const l of this.layers) this.layered.add(l);
    this.postfx = new PostFX(this.renderer, this.layered, this.quality);

    // Navigation
    this.nav = new NavWorld(this.universe, this.camera);
    this.orbit = new OrbitController(this.nav);
    this.input = new InputManager(canvas);
    this.input.handler = this.orbit;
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
    this.labels.onSelect = (id) => this.select(id);

    this.setInitialView();
    void this.loadCatalogs();
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  get layers(): Layer[] {
    return [this.extragalacticLayer, this.starsLayer, this.solarLayer, this.earthLayer];
  }

  /** Loads star data (parsed in a worker) and hands it to the layers. */
  private async loadCatalogs(): Promise<void> {
    try {
      const stars = await loadStarCatalog();
      this.starsLayer.setData(stars);
      this.stars = stars;
    } catch (e) {
      console.warn('Star catalogue unavailable, using a procedural star field', e);
      this.starsLayer.setData(proceduralStars(20_000));
    }
  }

  /** Start: Earth orbit, 20 000 km above Toronto, looking at Earth. */
  setInitialView(): void {
    this.camera.anchor = { body: 'earth', rotating: true };
    this.lookAtEarthFrom(43.6426, -79.3871, 20_000_000);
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

  private resize = (): void => {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio);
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
      skyBrightness: this.skyBrightness(),
    };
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
    return day * day * (3 - 2 * day) * air;
  }

  private tick = (now: number): void => {
    const dt = Math.min((now - this.lastTime) / 1000, 0.1);
    this.lastTime = now;

    // 1. time & universe
    this.clock.tick(dt);
    this.universe.update(this.clock.astro);

    // 2. navigation (anchor frame)
    this.nav.terrainHeight = this.earthLayer.terrainHeight;
    this.orbit.update(dt, this.input.keys);

    // 3. re-anchor if needed (preserves absolute pose)
    const anchor = this.camera.chooseAnchor(this.universe);
    this.camera.setAnchor(this.universe, anchor);
    this.camera.updateDerived(this.universe);

    // 4. layers
    const ctx = this.frameContext(dt);
    this.solarLayer.earthGlobe.cloudOpacity = this.earthLayer.tiles.hasVisibleTiles
      ? 1 - this.earthLayer.tilesWeight
      : 1;
    for (const l of this.layers) l.update(ctx);
    this.postfx.render(dt);

    this.updateLabels(ctx.skyBrightness);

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

  /** Selects an object by label id (info panel in Phase 7). */
  select(id: string | null): void {
    this.labels.selectedId = id;
    useStore.getState().setSelection(id);
  }

  private candidate(i: number): LabelCandidate {
    let c = this.labelPool[i];
    if (!c) {
      c = { id: '', text: '', kind: 'star', rel: new Vector3(), priority: 0, alpha: 0 };
      this.labelPool[i] = c;
    }
    c.offsetPx = 0;
    return c;
  }

  /** Gathers label candidates from bodies and named stars and updates the DOM overlay. */
  private updateLabels(skyBrightness: number): void {
    const out = this.labelCandidates;
    out.length = 0;
    let n = 0;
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
        c.alpha = def.kind === 'moon' ? 0.8 : 1;
        c.offsetPx = (b.radiusPx * this.pixelRatio) / this.pixelRatio;
        out.push(c);
      }
    }
    if (this.stars && this.starsLayer.active && skyBrightness < 0.4) {
      const camSun = this.camera.galactic.clone().sub(SUN_GALACTIC_LY);
      const limit = 1.6 + Math.max(0, Math.log2(50 / this.camera.fovY)) * 1.5;
      const pos = this.stars.positions;
      for (const s of this.stars.names) {
        if (s.i === 0) continue;
        const rel = new Vector3(pos[s.i * 3], pos[s.i * 3 + 1], pos[s.i * 3 + 2]).sub(camSun);
        const mag = apparentMagnitude(s.M, rel.length() * METERS_PER_LY);
        if (mag > limit) continue;
        const c = this.candidate(n++);
        c.id = `star:${s.i}`;
        c.text = s.n;
        c.kind = 'star';
        c.rel.copy(rel.applyMatrix3(GAL_TO_ECL));
        c.priority = mag;
        c.alpha = Math.min(1, (limit - mag) / 0.8) * this.starsLayer.fade;
        out.push(c);
      }
    }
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

    // Heading / pitch relative to the nearest body's local horizon
    const up = this.nav.upAt(nearest.body, cam.position, new Vector3());
    const north = this.nav.northAxis(nearest.body, new Vector3());
    const fwd = cam.forward(new Vector3());
    const pitch = (Math.asin(Math.max(-1, Math.min(1, fwd.dot(up)))) * 180) / Math.PI;
    const east = new Vector3().crossVectors(north, up).normalize();
    const northH = new Vector3().crossVectors(up, east).normalize();
    // Use camera up when looking straight down
    const hdgVec = Math.abs(pitch) > 80 ? cam.up(new Vector3()) : fwd;
    const heading = ((Math.atan2(hdgVec.dot(east), hdgVec.dot(northH)) * 180) / Math.PI + 360) % 360;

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
      distanceFromEarth: distEarth,
      distanceFromSun: distSun,
      fps,
      layers: this.layered.drawnLayers,
      simTime: this.clock.ms,
    });
    useStore.getState().setAttribution(this.earthLayer.attribution());
  }
}
