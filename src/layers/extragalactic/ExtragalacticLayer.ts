import { Vector3 } from 'three';
import type { FrameContext } from '../../engine/FrameContext';
import { Layer } from '../../engine/Layer';
import { raDecDistToGalactic } from '../../engine/frames';
import { pointSpriteForMagnitude } from '../../engine/photometry';
import { METERS_PER_MLY, METERS_PER_PC } from '../../engine/units';
import { PointSprites } from '../shared/PointSprites';

interface GalaxyStub {
  name: string;
  ra: number;
  dec: number;
  distMly: number;
  absMag: number;
}

/** Phase-1 stub list; Phase 5 replaces it with the full Local Group catalogue. */
const STUBS: GalaxyStub[] = [
  { name: 'Andromeda', ra: 10.6847, dec: 41.269, distMly: 2.54, absMag: -21.5 },
  { name: 'Triangulum', ra: 23.4621, dec: 30.66, distMly: 2.73, absMag: -18.8 },
  { name: 'LMC', ra: 80.8942, dec: -69.7561, distMly: 0.163, absMag: -18.1 },
  { name: 'SMC', ra: 13.1867, dec: -72.8286, distMly: 0.2, absMag: -16.8 },
  { name: 'M81', ra: 148.888, dec: 69.065, distMly: 11.8, absMag: -21.1 },
];

const _p = new Vector3();

/** Extragalactic layer: galactocentric galactic frame, mega-light-years. */
export class ExtragalacticLayer extends Layer {
  readonly name = 'extragalactic';
  readonly unitMeters = METERS_PER_MLY;
  private readonly sprites = new PointSprites(STUBS.length);
  private readonly positions = STUBS.map((g) =>
    raDecDistToGalactic(g.ra, g.dec, g.distMly * 1e6).divideScalar(1e6),
  );

  constructor() {
    super();
    this.scene.add(this.sprites.points);
  }

  update(ctx: FrameContext): void {
    const cam = ctx.camera.extragalactic;
    for (let i = 0; i < STUBS.length; i++) {
      _p.copy(this.positions[i]).sub(cam);
      const dMeters = _p.length() * METERS_PER_MLY;
      const pc = dMeters / METERS_PER_PC;
      const mag = STUBS[i].absMag + 5 * Math.log10(pc) - 5;
      const s = pointSpriteForMagnitude(mag, 6.5, 3);
      this.sprites.set(
        i,
        _p.x,
        _p.y,
        _p.z,
        0.8 * s.intensity,
        0.85 * s.intensity,
        1 * s.intensity,
        s.size * 1.5,
        s.alpha,
      );
    }
    this.sprites.commit(ctx.pixelRatio);
    this.active = true;
    this.syncCamera(ctx, ctx.camera.quatGal, 1e-9, 1e4);
  }
}
