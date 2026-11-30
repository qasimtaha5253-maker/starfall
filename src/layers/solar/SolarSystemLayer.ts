import { Color, Group, Mesh, type ShaderMaterial, Vector3 } from 'three';
import type { BodyId } from '../../data/bodies';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import type { BodyState } from '../../engine/Universe';
import { bodyLodWeights, projectedRadiusPx } from '../../engine/lod';
import { pointSpriteForMagnitude, reflectedMagnitude, SUN_APPARENT_MAG_1AU } from '../../engine/photometry';
import { METERS_PER_AU, METERS_PER_KM, METERS_PER_LY } from '../../engine/units';
import { createEllipsoidGeometry } from '../shared/ellipsoid';
import { PointSprites } from '../shared/PointSprites';
import { createBodyMaterial } from './bodyMaterial';
import { EarthGlobe } from './EarthGlobe';
import { loadTexture } from '../../data/assets';

const GAS_GIANT_BANDS: Partial<Record<BodyId, number>> = { jupiter: 14, saturn: 10, uranus: 4, neptune: 6 };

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

const _rel = new Vector3();
const _sunRel = new Vector3();
const _color = new Color();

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
  /** Optional hook so specialised layers (Earth globe) can replace a body's visuals. */
  readonly customBodies = new Set<BodyId>();
  readonly earthGlobe: EarthGlobe;
  private readonly sunDirTmp = new Vector3();

  constructor(ctxBodies: readonly BodyState[], segments = 128, atmosphereSteps = 12) {
    super();
    this.impostors = new PointSprites(ctxBodies.length);
    this.scene.add(this.impostors.points);
    for (const state of ctxBodies) {
      const def = state.def;
      const segs = def.kind === 'moon' && def.radiusKm < 300 ? 48 : segments;
      const geometry = createEllipsoidGeometry(def.radiusKm, def.polarRadiusKm, segs, Math.round(segs / 2));
      const material = createBodyMaterial({
        color: def.color,
        emissive: def.id === 'sun' ? 30 : 0,
        bands: GAS_GIANT_BANDS[def.id] ?? 0,
        seed: def.radiusKm % 17,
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
    // Specialised Earth
    this.earthGlobe = new EarthGlobe(segments * 1.5, atmosphereSteps);
    this.byId.get('earth')!.group.add(this.earthGlobe.group);
    this.customBodies.add('earth');
    // Moon texture
    const moon = this.byId.get('moon')!;
    loadTexture('moon/moon.jpg')
      .then((t) => {
        moon.material.uniforms.uMap.value = t;
        moon.material.uniforms.uHasMap.value = 1;
      })
      .catch(() => undefined);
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
      const w = bodyLodWeights(b.radiusPx);
      b.meshWeight = w.mesh;

      // Mesh
      b.group.position.copy(b.relKm);
      b.group.quaternion.copy(s.quaternion);
      const custom = this.customBodies.has(s.id);
      b.mesh.visible = !custom && w.mesh > 0.001;
      if (s.id === 'earth') {
        this.earthGlobe.group.visible = w.mesh > 0.001;
        if (this.earthGlobe.group.visible) {
          this.sunDirTmp.copy(s.position).negate().normalize();
          this.earthGlobe.update(
            _rel.clone().multiplyScalar(1 / METERS_PER_KM),
            this.sunDirTmp,
            s.inverseRotation,
            w.mesh,
          );
        }
      }
      if (b.mesh.visible) {
        const u = b.material.uniforms;
        u.uSunPos.value.copy(_sunRel).multiplyScalar(-1 / METERS_PER_KM);
        u.uOpacity.value = w.mesh;
        b.material.transparent = w.mesh < 0.999;
        b.material.depthWrite = true;
      }

      // Impostor
      let mag: number;
      if (s.id === 'sun') {
        mag = SUN_APPARENT_MAG_1AU + 5 * Math.log10(Math.max(d, 1) / METERS_PER_AU);
      } else {
        const bodyToSun = s.position.length();
        // phase angle between (body→sun) and (body→camera)
        const toCamX = _rel.x / d;
        const toCamY = _rel.y / d;
        const toCamZ = _rel.z / d;
        const toSunX = -s.position.x / bodyToSun;
        const toSunY = -s.position.y / bodyToSun;
        const toSunZ = -s.position.z / bodyToSun;
        const phase = Math.acos(
          Math.min(1, Math.max(-1, toCamX * toSunX + toCamY * toSunY + toCamZ * toSunZ)),
        );
        mag = reflectedMagnitude(s.radius, s.def.albedo, bodyToSun, d, phase);
      }
      const sprite = pointSpriteForMagnitude(mag, 6.5, 2.2);
      _color.set(s.def.color).convertSRGBToLinear();
      const intensity = sprite.intensity * (s.id === 'sun' ? 4 : 1);
      this.impostors.set(
        i,
        b.relKm.x,
        b.relKm.y,
        b.relKm.z,
        _color.r * intensity,
        _color.g * intensity,
        _color.b * intensity,
        Math.max(sprite.size, Math.min(b.radiusPx * 2.5, 40)),
        sprite.alpha * w.point,
      );
    }
    this.impostors.commit(ctx.pixelRatio);

    const near = Math.max(1e-7, (nearestSurface / METERS_PER_KM) * 0.25);
    const far = Math.max(1e10, (farthest / METERS_PER_KM) * 4);
    this.syncCamera(ctx, camera.quatEcl, near, far);
  }

  override dispose(): void {
    super.dispose();
    this.earthGlobe.dispose();
    this.impostors.dispose();
  }
}
