import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial } from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { WGS84_A, enuToEcefMatrix, geodeticToEcef, quaternionFromMatrix3 } from '../../engine/frames';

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
  /** Altitude (m above the ellipsoid) at which this layer turns off. */
  maxAltitude = 3_000_000;
  /** 0..1 fade used by tiles / globe cross-fade (1 = near ground). */
  nearness = 1;

  constructor() {
    super();
    this.scene.add(this.ecefRoot);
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
    const altitude = cam.ecef.length() - WGS84_A; // rough; precise altitude is in telemetry
    this.active = altitude < this.maxAltitude;
    if (!this.active) return;
    this.ecefRoot.position.copy(cam.ecef).negate();
    this.ecefRoot.updateMatrixWorld(true);
    const near = Math.max(0.05, Math.min(altitude * 0.05, 1_000));
    this.syncCamera(ctx, cam.quatEcef, near, 4e7);
  }
}

/**
 * Precision test fixture: a 553 m CN-Tower-sized pillar and 1 m cubes at its
 * base. If these stay rock-steady at street level, the floating-origin chain
 * works. Removed from the scene once real 3D tiles are present.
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
