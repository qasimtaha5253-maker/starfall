import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type WebGLRenderer,
} from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import {
  ecefToGeodetic,
  enuToEcefMatrix,
  geodeticToEcef,
  geodeticUp,
  quaternionFromMatrix3,
} from '../../engine/frames';
import { smoothstep } from '../../engine/lod';
import { EarthTiles, type Attribution } from './EarthTiles';

/** Altitude band (m) over which 3D tiles fade in over the textured globe. */
export const TILES_FADE_START = 3_000_000;
export const TILES_FADE_END = 1_200_000;

const _sun = new Vector3();
const _up = new Vector3();
const _down = new Vector3();
const _probe = new Vector3();

/**
 * Earth layer: Earth-centred Earth-fixed frame, metres.
 * Hosts geometry that needs metre precision near the ground (Google 3D Tiles,
 * imagery tiles, landmarks). Every object is placed at (ecef − cameraEcef).
 */
export class EarthLayer extends Layer {
  readonly name = 'earth';
  readonly unitMeters = 1;
  /** Root whose position is (−cameraEcef): children use absolute ECEF coordinates. */
  readonly ecefRoot = new Group();
  readonly tiles: EarthTiles;
  /** 0..1 tiles visibility (1 = near ground). */
  tilesWeight = 0;
  /** Terrain height (m above ellipsoid) under the camera, from tiles, if known. */
  terrainHeight: number | null = null;
  private terrainTimer = 0;
  private readonly lastTerrainProbe = new Vector3(Infinity, 0, 0);
  private sinceProbe = 0;
  private readonly geo = { lat: 0, lon: 0, height: 0 };
  /** Camera ECEF at the last update (the tiles' world origin). */
  private readonly lastCameraEcef = new Vector3();

  constructor(
    private readonly renderer: WebGLRenderer,
    options: { googleKey?: string; imageryUrl?: string; imageryLevels?: number; debugFixture?: boolean },
  ) {
    super();
    this.scene.add(this.ecefRoot);
    this.tiles = new EarthTiles(renderer, this.camera, options);
    this.ecefRoot.add(this.tiles.group);
    if (options.debugFixture) this.addAtGeodetic(createPrecisionFixture(), 43.6426, -79.3871, 76);
  }

  /**
   * Adds a local-tangent-plane object (built in ENU metres, +z up) at a
   * geodetic location. Precision is preserved because the object's large ECEF
   * translation lives in a float64 matrix on the CPU.
   */
  addAtGeodetic(object: Group | Mesh, lat: number, lon: number, height: number): void {
    const holder = new Group();
    geodeticToEcef(lat, lon, height, holder.position);
    holder.quaternion.copy(quaternionFromMatrix3(enuToEcefMatrix(lat, lon)));
    holder.add(object);
    this.ecefRoot.add(holder);
  }

  update(ctx: FrameContext): void {
    const cam = ctx.camera;
    ecefToGeodetic(cam.ecef, this.geo);
    const altitude = this.geo.height;
    this.tilesWeight = 1 - smoothstep(TILES_FADE_END, TILES_FADE_START, altitude);
    this.active = this.tilesWeight > 0.001;
    if (!this.active) {
      this.terrainHeight = null;
      return;
    }
    this.ecefRoot.position.copy(cam.ecef).negate();
    this.lastCameraEcef.copy(cam.ecef);
    this.ecefRoot.updateMatrixWorld(true);
    const near = Math.max(0.3, Math.min(Math.max(altitude, 1) * 0.02, 2_000));
    this.syncCamera(ctx, cam.quatEcef, near, 3e7);

    const earth = ctx.universe.get('earth');
    _sun.copy(earth.position).negate().normalize().applyMatrix3(earth.inverseRotation);
    geodeticUp(cam.ecef, _up);
    // Error target is specified in CSS px; tiles measure device px.
    this.tiles.setErrorTarget(ctx.quality.tilesErrorTarget * ctx.pixelRatio);
    this.tiles.update(this.renderer, this.camera, cam.ecef, _up, altitude, _sun, this.tilesWeight);

    // Terrain height under the camera (≈ 5 Hz) for the soft ground collision.
    this.terrainTimer -= ctx.dt;
    this.sinceProbe += ctx.dt;
    if (altitude >= 20_000) {
      this.terrainHeight = null;
    } else if (
      this.terrainTimer <= 0 &&
      (this.terrainHeight === null ||
        this.sinceProbe > 2 ||
        cam.ecef.distanceToSquared(this.lastTerrainProbe) > 0.25)
    ) {
      // Re-probe after moving ≥ 0.5 m, while unknown, or every 2 s as tiles refine
      // (ray casts against tiles are CPU work).
      this.terrainTimer = 0.25;
      this.sinceProbe = 0;
      this.lastTerrainProbe.copy(cam.ecef);
      const d = this.tiles.raycast(_down.copy(_up).negate());
      this.terrainHeight = d >= 0 ? altitude - d : null;
    }
  }

  /**
   * Terrain height (m above the ellipsoid) at a geodetic point from the loaded
   * 3D tiles (cast down from 9 km), or null where no tile is loaded yet.
   */
  groundHeightAt(lat: number, lon: number): number | null {
    if (!this.active || !this.tiles.hasVisibleTiles) return null;
    const start = 9_000;
    const top = geodeticToEcef(lat, lon, start, _probe);
    const origin = top.sub(this.lastCameraEcef);
    geodeticUp(geodeticToEcef(lat, lon, 0, _down), _down).negate();
    const d = this.tiles.raycast(_down, origin);
    return d >= 0 && d < start + 500 ? start - d : null;
  }

  /** Distance along an ECEF direction from the camera to the first tile hit, or -1. */
  raycastFromCamera(dirEcef: Vector3): number {
    if (!this.active || !this.tiles.hasVisibleTiles) return -1;
    return this.tiles.raycast(dirEcef);
  }

  attribution(): Attribution | null {
    return this.active ? this.tiles.attribution() : null;
  }

  override dispose(): void {
    super.dispose();
    this.tiles.dispose();
  }
}

/**
 * Precision test fixture: a 553 m CN-Tower-sized pillar and 1 m cubes at its
 * base. If these stay rock-steady at street level, the floating-origin chain
 * works. Enabled with `?debug`.
 */
export function createPrecisionFixture(): Group {
  const g = new Group();
  const tower = new Mesh(
    new CylinderGeometry(8, 15, 553, 24).rotateX(Math.PI / 2).translate(0, 0, 553 / 2),
    new MeshBasicMaterial({ color: 0x9fe8ff, wireframe: true }),
  );
  g.add(tower);
  for (let i = 0; i < 10; i++) {
    const cube = new Mesh(
      new BoxGeometry(1, 1, 1),
      new MeshBasicMaterial({ color: i % 2 ? 0xff4060 : 0xffffff }),
    );
    cube.position.set(30 + i * 2, 0, 0.5);
    g.add(cube);
  }
  return g;
}
