import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three';
import { enuToEcefMatrix, geodeticToEcef, quaternionFromMatrix3 } from '../engine/frames';
import { tileExtent, tileGrid, type PanoMetadata, type StreetViewApi } from './streetViewApi';

const RADIUS = 900; // m — far enough that small camera offsets show no parallax
const DEG = Math.PI / 180;
const MAX_PARALLEL = 6;

interface TileMesh {
  mesh: Mesh;
  material: MeshBasicMaterial;
  z: number;
}

/**
 * A Street View panorama as a sphere around its capture point: one patch per
 * tile, so tiles stream in independently (a coarse zoom first, then sharper
 * levels drawn on top). Oriented in the local East-North-Up frame with the
 * panorama heading and tilt.
 */
export class PanoramaSphere {
  readonly group = new Group();
  readonly ecef = new Vector3();
  private readonly tiles: TileMesh[] = [];
  private opacity = 0;
  private disposed = false;
  /** Resolves when the coarse level is complete (ready to cross-fade in). */
  readonly ready: Promise<void>;
  private queue: (() => Promise<void>)[] = [];
  private running = 0;

  constructor(
    readonly meta: PanoMetadata,
    private readonly api: StreetViewApi,
    eyeHeight: number,
    detailZoom: number,
  ) {
    geodeticToEcef(meta.lat, meta.lng, eyeHeight, this.ecef);
    this.group.position.copy(this.ecef);
    this.group.quaternion.copy(quaternionFromMatrix3(enuToEcefMatrix(meta.lat, meta.lng)));
    this.group.renderOrder = -5;
    const coarse = Math.min(2, detailZoom);
    this.ready = this.loadLevel(coarse, 0);
    if (detailZoom > coarse) void this.ready.then(() => this.loadLevel(detailZoom, 1));
  }

  /** Direction (ENU) of an image point; undoes the panorama tilt about the lateral axis. */
  private dirFor(azDeg: number, elDeg: number, out: Vector3): Vector3 {
    const a = azDeg * DEG;
    const e = elDeg * DEG;
    out.set(Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e));
    const pitch = -(this.meta.tilt - 90) * DEG;
    if (Math.abs(pitch) > 1e-6) {
      const h = this.meta.heading * DEG;
      const axis = new Vector3(Math.cos(h), -Math.sin(h), 0); // right of the panorama heading
      out.applyAxisAngle(axis, pitch);
    }
    return out;
  }

  private buildPatch(z: number, x: number, y: number): BufferGeometry {
    const ext = tileExtent(this.meta, z, x, y);
    const nu = Math.max(2, Math.ceil(Math.abs(ext.az1 - ext.az0) / 6) + 1);
    const nv = Math.max(2, Math.ceil(Math.abs(ext.el0 - ext.el1) / 6) + 1);
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    const d = new Vector3();
    for (let j = 0; j < nv; j++) {
      const t = j / (nv - 1);
      const el = ext.el0 + (ext.el1 - ext.el0) * t;
      for (let i = 0; i < nu; i++) {
        const s = i / (nu - 1);
        const az = ext.az0 + (ext.az1 - ext.az0) * s;
        this.dirFor(az, el, d).multiplyScalar(RADIUS);
        pos.push(d.x, d.y, d.z);
        uv.push(s * ext.uMax, 1 - t * ext.vMax);
      }
    }
    for (let j = 0; j < nv - 1; j++)
      for (let i = 0; i < nu - 1; i++) {
        const a = j * nu + i;
        idx.push(a, a + nu, a + 1, a + 1, a + nu, a + nu + 1);
      }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  private async loadTile(z: number, x: number, y: number, order: number): Promise<void> {
    if (this.disposed) return;
    const url = await this.api.tileUrl(this.meta.panoId, z, x, y);
    const res = await fetch(url);
    if (!res.ok || this.disposed) return;
    const bmp = await createImageBitmap(await res.blob(), { imageOrientation: 'flipY' });
    if (this.disposed) {
      bmp.close();
      return;
    }
    const tex = new Texture(bmp);
    tex.colorSpace = SRGBColorSpace;
    tex.flipY = false; // flipped while decoding
    tex.generateMipmaps = false;
    tex.minFilter = LinearFilter;
    tex.magFilter = LinearFilter;
    tex.needsUpdate = true;
    const material = new MeshBasicMaterial({
      map: tex,
      side: DoubleSide,
      transparent: true,
      opacity: this.opacity,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new Mesh(this.buildPatch(z, x, y), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -10 + order;
    this.group.add(mesh);
    this.tiles.push({ mesh, material, z });
  }

  private loadLevel(z: number, order: number): Promise<void> {
    const g = tileGrid(this.meta, z);
    const jobs: Promise<void>[] = [];
    for (let y = 0; y < g.rows; y++)
      for (let x = 0; x < g.cols; x++)
        jobs.push(
          new Promise<void>((resolve) => {
            this.queue.push(() =>
              this.loadTile(z, x, y, order)
                .catch(() => undefined)
                .finally(resolve),
            );
          }),
        );
    this.pump();
    return Promise.all(jobs).then(() => undefined);
  }

  private pump(): void {
    while (this.running < MAX_PARALLEL && this.queue.length) {
      const job = this.queue.shift()!;
      this.running++;
      void job().finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  setOpacity(o: number): void {
    this.opacity = o;
    for (const t of this.tiles) t.material.opacity = o;
    this.group.visible = o > 0.001;
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    for (const t of this.tiles) {
      t.mesh.geometry.dispose();
      (t.material.map?.image as ImageBitmap | undefined)?.close?.();
      t.material.map?.dispose();
      t.material.dispose();
    }
    this.tiles.length = 0;
    this.group.removeFromParent();
  }
}
