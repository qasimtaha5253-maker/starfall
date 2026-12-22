import { Color, Group, Mesh, type ShaderMaterial, Vector2, Vector3 } from 'three';
import type { BodyId } from '../../data/bodies';
import { loadOptionalTexture, loadTexture } from '../../data/assets';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import type { BodyState, Universe } from '../../engine/Universe';
import { bodyLodWeights, logFadeIn, logFadeOut, projectedRadiusPx, smoothstep } from '../../engine/lod';
import { pointSpriteForMagnitude, reflectedMagnitude, SUN_APPARENT_MAG_1AU } from '../../engine/photometry';
import { METERS_PER_AU, METERS_PER_KM, METERS_PER_LY } from '../../engine/units';
import {
  createBodyShadows,
  findShadows,
  setShadowUniforms,
  sunlightAt,
  type ShadowUniforms,
} from '../../engine/shadows';
import { createEllipsoidGeometry } from '../shared/ellipsoid';
import { glareRadius } from '../shared/glare';
import { PointSprites } from '../shared/PointSprites';
import { AsteroidBelt } from './AsteroidBelt';
import { createBodyMaterial } from './bodyMaterial';
import { EarthGlobe } from './EarthGlobe';
import { OrbitLines } from './OrbitLines';
import { SATURN_RING_OUTER_KM } from './ringProfile';
import { SaturnRings } from './SaturnRings';
import { SmallBodies } from './SmallBodies';
import { SunCorona } from './SunCorona';

/** Per-body render state. */
export interface BodyRenderable {
  readonly state: BodyState;
  readonly group: Group;
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  /** Camera-relative position (layer units, km). */
  readonly relKm: Vector3;
  distance: number;
  radiusPx: number;
  meshWeight: number;
}

/** Optional real textures (Solar System Scope, CC BY 4.0) if `npm run data` could fetch them. */
const PLANET_TEXTURES: Partial<Record<BodyId, string>> = {
  sun: 'planets/sun.jpg',
  mercury: 'planets/mercury.jpg',
  venus: 'planets/venus.jpg',
  mars: 'planets/mars.jpg',
  jupiter: 'planets/jupiter.jpg',
  saturn: 'planets/saturn.jpg',
  uranus: 'planets/uranus.jpg',
  neptune: 'planets/neptune.jpg',
};

const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);

const _rel = new Vector3();
const _sunRel = new Vector3();
const _color = new Color();
const _sunDir = new Vector3();
const _tmp = new Vector3();
const _shadows = createBodyShadows();
const _ringShadows = createBodyShadows();
const _centre = new Vector3();
const _half = new Vector2();
const _white = new Color(1, 1, 1);

/**
 * Solar-System layer: heliocentric ecliptic J2000 frame, kilometres.
 * Bodies are full ellipsoids when resolved and fade to point impostors with
 * physically based brightness (albedo, phase angle, distance) when small.
 */
export class SolarSystemLayer extends Layer {
  readonly name = 'solar';
  readonly unitMeters = METERS_PER_KM;
  readonly bodies: BodyRenderable[] = [];
  readonly byId = new Map<BodyId, BodyRenderable>();
  private readonly impostors: PointSprites;
  readonly earthGlobe: EarthGlobe;
  readonly rings: SaturnRings;
  readonly corona: SunCorona;
  readonly orbits: OrbitLines;
  readonly belt: AsteroidBelt;
  /** Asteroids and comets added from search. */
  readonly smallBodies = new SmallBodies();
  /** The Sun as a source of lens flare: direction (ecliptic axes) and how much of it shows as a point. */
  readonly sunGlare = { direction: new Vector3(), magnitude: 0, strength: 0 };
  /** User toggle for orbit lines. */
  showOrbits = true;

  constructor(universe: Universe, segments = 128, atmosphereSteps = 12, asteroidCount = 12_000) {
    super();
    const states = universe.bodies;
    this.impostors = new PointSprites(states.length);
    for (const state of states) {
      const def = state.def;
      const segs = def.kind === 'moon' && def.radiusKm < 300 ? 48 : segments;
      const geometry = createEllipsoidGeometry(def.radiusKm, def.polarRadiusKm, segs, Math.round(segs / 2));
      const material = createBodyMaterial({
        id: def.id,
        color: def.color,
        emissive: def.id === 'sun' ? 9 : 0,
        seed: def.radiusKm % 17,
        ringShadow: def.id === 'saturn',
      });
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      const group = new Group();
      group.name = def.id;
      group.add(mesh);
      this.scene.add(group);
      const r: BodyRenderable = {
        state,
        group,
        mesh,
        material,
        relKm: new Vector3(),
        distance: 0,
        radiusPx: 0,
        meshWeight: 0,
      };
      this.bodies.push(r);
      this.byId.set(def.id, r);
    }

    // Earth: specialised globe with atmosphere
    this.earthGlobe = new EarthGlobe(segments * 1.5, atmosphereSteps);
    this.byId.get('earth')!.group.add(this.earthGlobe.group);
    this.byId.get('earth')!.mesh.visible = false;

    // Saturn's rings, Sun corona
    const saturn = this.byId.get('saturn')!;
    this.rings = new SaturnRings(saturn.state.def.radiusKm, saturn.state.def.polarRadiusKm);
    saturn.group.add(this.rings.mesh);
    this.corona = new SunCorona();
    this.byId.get('sun')!.group.add(this.corona.mesh);

    // Orbits and asteroid belt (Sun-centred)
    this.orbits = new OrbitLines(universe, universe.time!);
    this.scene.add(this.orbits.group);
    this.belt = new AsteroidBelt(asteroidCount);
    this.scene.add(this.belt.points);
    this.scene.add(this.smallBodies.group);

    this.scene.add(this.impostors.points);
  }

  /** Bodies whose texture was requested (loaded on first sight to save GPU memory). */
  private readonly texRequested = new Set<BodyId>();

  /** Starts loading a body's texture the first time it is resolved on screen. */
  private requestTexture(id: BodyId): void {
    if (this.texRequested.has(id)) return;
    this.texRequested.add(id);
    const b = this.byId.get(id)!;
    const path = id === 'moon' ? 'moon/moon.jpg' : PLANET_TEXTURES[id];
    if (!path) return;
    void (id === 'moon' ? loadTexture(path).catch(() => null) : loadOptionalTexture(path)).then((tex) => {
      if (!tex) return;
      b.material.uniforms.uMap.value = tex;
      b.material.uniforms.uHasMap.value = 1;
    });
    if (id === 'saturn') {
      void loadOptionalTexture('planets/saturn-ring.png').then((ringTex) => {
        if (!ringTex) return;
        this.rings.material.uniforms.uMap.value = ringTex;
        this.rings.material.uniforms.uHasMap.value = 1;
      });
    }
  }

  update(ctx: FrameContext): void {
    const { camera, universe } = ctx;
    const sun = universe.get('sun');
    camera.relativeTo(universe, sun, _sunRel); // camera − sun, metres
    const sunDist = _sunRel.length();
    this.active = sunDist < 2 * METERS_PER_LY;
    if (!this.active) return;

    let nearestSurface = Number.POSITIVE_INFINITY;
    let farthest = 0;

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      const s = b.state;
      camera.relativeTo(universe, s, _rel); // camera − body (m)
      const d = _rel.length();
      b.distance = d;
      b.relKm.copy(_rel).multiplyScalar(-1 / METERS_PER_KM);
      nearestSurface = Math.min(nearestSurface, d - s.radius);
      farthest = Math.max(farthest, d);

      b.radiusPx = projectedRadiusPx(s.radius, d, ctx.pixelsPerRadian);
      if (b.radiusPx > 2.5 && s.id !== 'earth') this.requestTexture(s.id);
      const w = bodyLodWeights(b.radiusPx);
      b.meshWeight = w.mesh;

      b.group.position.copy(b.relKm);
      b.group.quaternion.copy(s.quaternion);
      b.group.visible = w.mesh > 0.001 || s.id === 'sun' || s.id === 'saturn';
      _sunDir.copy(s.position).negate().normalize(); // body → Sun (ecliptic)

      findShadows(universe, s, _shadows);

      if (s.id === 'earth') {
        this.earthGlobe.setShadows(_shadows);
        if (b.group.visible)
          this.earthGlobe.update(
            _tmp.copy(_rel).multiplyScalar(1 / METERS_PER_KM),
            _sunDir,
            s.inverseRotation,
            w.mesh,
          );
      } else {
        b.mesh.visible = w.mesh > 0.001;
        if (b.mesh.visible) {
          const u = b.material.uniforms;
          u.uSunPos.value.copy(_sunRel).multiplyScalar(-1 / METERS_PER_KM);
          u.uSunDirBody.value.copy(_sunDir).applyMatrix3(s.inverseRotation);
          u.uOpacity.value = w.mesh;
          // A tiny Sun is blinding white; its surface colours show once it is a real disc.
          if (s.id === 'sun') u.uEmissive.value = 9 * (1 + 12 * logFadeOut(b.radiusPx, 5, 14));
          setShadowUniforms(u as unknown as ShadowUniforms, _shadows);
          b.material.transparent = w.mesh < 0.999;
        }
      }

      if (s.id === 'saturn') {
        findShadows(universe, s, _ringShadows, SATURN_RING_OUTER_KM);
        setShadowUniforms(this.rings.material.uniforms as unknown as ShadowUniforms, _ringShadows);
        this.rings.update(
          _tmp.copy(_sunDir).applyMatrix3(s.inverseRotation),
          _rel
            .clone()
            .multiplyScalar(1 / METERS_PER_KM)
            .applyMatrix3(s.inverseRotation),
          // Rings resolve before the planet does (they are ~2.3× wider).
          bodyLodWeights(b.radiusPx * 2.3).mesh,
        );
      }
      if (s.id === 'sun') {
        // Corona visible when the Sun is resolved, and in full once the Moon hides the disc.
        const totality = 1 - Math.min(1, ctx.sunlight * 50);
        this.corona.update(s.def.radiusKm, Math.max(logFadeIn(b.radiusPx, 1.5, 6), 1.6 * totality) * 0.55);
      }

      // Impostor
      let mag: number;
      if (s.id === 'sun') {
        mag = SUN_APPARENT_MAG_1AU + 5 * Math.log10(Math.max(d, 1) / METERS_PER_AU);
      } else {
        const bodyToSun = s.position.length();
        const toCam = _tmp.copy(_rel).divideScalar(d);
        const phase = Math.acos(Math.min(1, Math.max(-1, -toCam.dot(s.position) / bodyToSun)));
        mag = reflectedMagnitude(s.radius, s.def.albedo, bodyToSun, d, phase);
        // A moon inside its planet's shadow goes dark (ours keeps a dim copper glow).
        if (_shadows.count > 0) {
          const lit = sunlightAt(_shadows, _centre);
          mag -= 2.5 * Math.log10(Math.max(lit, s.id === 'moon' ? 0.02 : 1e-4));
        }
      }
      const sprite = pointSpriteForMagnitude(mag, 6.5, 2.2);
      _color.set(s.def.color).convertSRGBToLinear();
      // To the eye, a planet's point of light is much paler than its surface.
      if (s.id !== 'sun') _color.lerp(_white, 0.5);
      // The Sun's glare goes with its disc in a solar eclipse, leaving the corona around the Moon.
      let glare = s.id === 'sun' ? Math.sqrt(ctx.sunlight) : 1;
      // The new Moon in front of it is a black disc, not a dot of light.
      if (s.id === 'moon' && ctx.sunlight < 1) glare = 0;
      const intensity = sprite.intensity * (s.id === 'sun' ? 4 * glare : 1);
      // Daylight sky hides faint dots (but not the Sun or the Moon).
      const sky = s.id === 'sun' || s.id === 'moon' ? 1 : 1 - 0.95 * ctx.skyBrightness;
      this.impostors.set(
        i,
        b.relKm.x,
        b.relKm.y,
        b.relKm.z,
        _color.r * intensity,
        _color.g * intensity,
        _color.b * intensity,
        Math.max(sprite.size, Math.min(b.radiusPx * 2.5, 40)),
        sprite.alpha * w.point * sky * glare,
      );
      // Glow and spikes: planets as long as they are points; the Sun until its disc is large.
      const discPx = b.radiusPx / ctx.pixelRatio;
      const spiky = s.id === 'sun' ? logFadeOut(discPx, 25, 90) : 1 - smoothstep(0.4, 1.5, b.radiusPx);
      const dim = Math.min(1, 6 / Math.max(intensity, 1e-6)); // the Sun's core is far brighter than its glare
      this.impostors.setGlare(
        i,
        glareRadius(mag, ctx.glare) * (s.id === 'sun' ? 1.4 : 1),
        spiky * dim * sprite.alpha * sky * glare * (1 - 0.5 * ctx.skyBrightness),
        Math.max(sprite.size / 2, discPx),
      );
      if (s.id === 'sun') {
        this.sunGlare.magnitude = mag;
        this.sunGlare.strength = glare * spiky;
        this.sunGlare.direction.copy(_rel).divideScalar(-d);
      }
    }
    _half.set(ctx.width, ctx.height).divideScalar(2 * ctx.pixelRatio);
    this.impostors.commit(ctx.pixelRatio, _half);

    // Orbits: visible from interplanetary distances; hidden near the ground.
    const earth = this.byId.get('earth')!;
    const orbitVis = this.showOrbits && earth.distance > 2e8;
    this.orbits.update(
      (id) => this.byId.get(id)!.relKm,
      (id) => this.byId.get(id)!.radiusPx,
      (id) => this.byId.get(id)!.distance,
      orbitVis,
    );
    const orbitFar = logFadeOut(sunDist, 3e14, 3e15);
    const nearEarth = logFadeIn(earth.distance, 1e9, 2e10);
    for (const o of this.orbits.lines)
      o.material.uniforms.uOpacity.value *= orbitFar * (o.parent.id === 'sun' ? nearEarth : 1);

    // Asteroid belt: an overview feature, visible from beyond ~0.03 AU of Earth.
    const beltOpacity =
      logFadeIn(earth.distance, 5e9, 1e11) * logFadeOut(sunDist, 2e13, 2e14) * (1 - ctx.skyBrightness);
    this.belt.points.position.copy(_sunRel).multiplyScalar(-1 / METERS_PER_KM);
    this.belt.update((ctx.time.date.getTime() - J2000_MS) / 86_400_000, beltOpacity * 0.3, ctx.pixelRatio);

    // Searched asteroids/comets: visible from space, hidden near the ground and in daylight.
    this.smallBodies.update(
      _tmp.copy(_sunRel).multiplyScalar(-1 / METERS_PER_KM),
      ctx.time.tt + 2451545.0,
      logFadeIn(earth.distance, 2e7, 2e8) * (1 - ctx.skyBrightness),
      ctx.pixelRatio,
    );

    const near = Math.max(1e-7, (nearestSurface / METERS_PER_KM) * 0.25);
    const far = Math.max(1e10, (farthest / METERS_PER_KM) * 4);
    this.syncCamera(ctx, camera.quatEcl, near, far);
  }

  override dispose(): void {
    super.dispose();
    this.impostors.dispose();
    this.earthGlobe.dispose();
    this.rings.dispose();
    this.corona.dispose();
    this.orbits.dispose();
    this.belt.dispose();
    this.smallBodies.dispose();
  }
}
