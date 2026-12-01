import { type Matrix3, Vector3 } from 'three';
import type { EarthLabels as EarthLabelData } from '../../data/earthData';
import { geodeticToEcef, geodeticUp } from '../../engine/frames';
import { smoothstep } from '../../engine/lod';
import { groundDistance, streetRank, StreetTileCache } from '../../data/streetTiles';
import type { EarthLayer } from './EarthLayer';

export type EarthLabelKind = 'country' | 'state' | 'city' | 'locality' | 'street';

export interface EarthLabelCandidate {
  id: string;
  text: string;
  kind: EarthLabelKind;
  /** Camera → label, ecliptic axes (m). */
  rel: Vector3;
  /** Camera → a point further along a street (for text direction). */
  along?: Vector3;
  priority: number;
  alpha: number;
  distance: number;
}

export interface EarthLabelToggles {
  borders: boolean;
  cities: boolean;
  streets: boolean;
}

interface Point {
  lat: number;
  lon: number;
  /** ECEF on the ellipsoid and the geodetic normal. */
  ecef: Vector3;
  normal: Vector3;
  /** Terrain height from the 3D tiles once known. */
  height: number | null;
  blocked: boolean;
  checkAt: number;
}

const _rel = new Vector3();
const _p = new Vector3();
const _p2 = new Vector3();
const _dir = new Vector3();

function point(lat: number, lon: number): Point {
  const ecef = geodeticToEcef(lat, lon, 0);
  return { lat, lon, ecef, normal: geodeticUp(ecef), height: null, blocked: false, checkAt: 0 };
}

/** Web-map zoom level that matches a camera altitude (m). */
export function zoomForAltitude(alt: number): number {
  return Math.log2(1.35e8 / Math.max(alt, 30));
}

/**
 * Altitude-dependent Earth labels: country names from orbit, provinces and
 * cities closer in (Natural Earth), and OpenStreetMap street and
 * neighbourhood names near the ground. Labels sit on the 3D tiles (terrain
 * height from ray casts) and hide when below the horizon or blocked by
 * terrain or buildings (amortised ray casts against the tiles).
 */
export class EarthLabels {
  private countries: (Point & { name: string; min: number; max: number })[] = [];
  private states: (Point & { name: string; rank: number })[] = [];
  private cities: (Point & { name: string; min: number; pop: number; cap: number })[] = [];
  private readonly near = new Map<string, Point>();
  readonly streets = new StreetTileCache();
  /** True while OSM-derived labels are on screen (attribution). */
  osmVisible = false;
  /** Where each recently shown label points (for taps). */
  private readonly shown = new Map<
    string,
    { name: string; kind: EarthLabelKind; lat: number; lon: number }
  >();

  /** Place behind a label id that was on screen recently (tap → fly there). */
  lookup(id: string): { name: string; kind: EarthLabelKind; lat: number; lon: number } | null {
    return this.shown.get(id) ?? null;
  }

  constructor(private readonly earthLayer: EarthLayer) {}

  setData(d: EarthLabelData): void {
    this.countries = d.countries.map(([name, lat, lon, min, max]) => ({
      ...point(lat, lon),
      name,
      min,
      max,
    }));
    this.states = d.states.map(([name, lat, lon, rank]) => ({ ...point(lat, lon), name, rank }));
    this.cities = d.cities.map(([name, lat, lon, min, pop, cap]) => ({
      ...point(lat, lon),
      name,
      min,
      pop,
      cap,
    }));
  }

  private nearPoint(key: string, lat: number, lon: number): Point {
    let p = this.near.get(key);
    if (!p) {
      p = point(lat, lon);
      this.near.set(key, p);
      if (this.near.size > 4000) this.near.delete(this.near.keys().next().value!);
    }
    return p;
  }

  /**
   * Collects visible labels.
   * @param cam camera ECEF (m)
   * @param camLat,camLon camera geodetic position
   * @param alt camera height above the ellipsoid (m)
   * @param toEcl Earth's body → ecliptic rotation
   * @param terrain terrain height under the camera, if known
   */
  gather(
    cam: Vector3,
    camLat: number,
    camLon: number,
    alt: number,
    toEcl: Matrix3,
    terrain: number | null,
    toggles: EarthLabelToggles,
    push: (c: EarthLabelCandidate) => void,
  ): void {
    const z = zoomForAltitude(alt);
    const now = performance.now();
    let heightBudget = 6;
    let rayBudget = 8;
    const tilesUp = this.earthLayer.active;

    /** Horizon test, terrain height and occlusion; returns the distance or -1 if hidden. */
    const place = (p: Point, lift: number, out: Vector3, fineNear: number): number => {
      // Below the horizon (geodetic normal faces away from the camera)?
      if (_rel.copy(cam).sub(p.ecef).dot(p.normal) < -50) return -1;
      const flat = p.ecef.distanceTo(cam);
      if (tilesUp && flat < fineNear) {
        if (p.height === null && heightBudget > 0) {
          heightBudget--;
          p.height = this.earthLayer.groundHeightAt(p.lat, p.lon);
        }
      }
      const h = (p.height ?? (flat < fineNear ? (terrain ?? 0) : 0)) + lift;
      out.copy(p.ecef).addScaledVector(p.normal, h);
      _dir.copy(out).sub(cam);
      const d = _dir.length();
      if (tilesUp && d < fineNear) {
        if (now >= p.checkAt && rayBudget > 0) {
          rayBudget--;
          const hit = this.earthLayer.raycastFromCamera(_dir.divideScalar(d));
          p.blocked = hit >= 0 && hit < d - Math.max(15, d * 0.02);
          p.checkAt = now + 350 + Math.random() * 300;
        }
        if (p.blocked) return -1;
      }
      return d;
    };

    if (this.shown.size > 3000) this.shown.clear();
    const emit = (
      id: string,
      text: string,
      kind: EarthLabelKind,
      pos: Vector3,
      d: number,
      priority: number,
      alpha: number,
      along?: Vector3,
      at?: Point,
    ) => {
      if (alpha < 0.05) return;
      if (at) this.shown.set(id, { name: text, kind, lat: at.lat, lon: at.lon });
      push({
        id,
        text,
        kind,
        rel: new Vector3().copy(pos).sub(cam).applyMatrix3(toEcl),
        along: along ? new Vector3().copy(along).sub(cam).applyMatrix3(toEcl) : undefined,
        priority,
        alpha,
        distance: d,
      });
    };

    // Countries (with the borders layer), from orbit down to ~250 km.
    if (toggles.borders && alt > 250_000) {
      const a = smoothstep(250_000, 600_000, alt);
      for (const c of this.countries) {
        if (z < c.min - 1 || z > c.max + 1.5) continue;
        const d = place(c, 0, _p, 0);
        if (d < 0) continue;
        emit(
          `earth:country:${c.name}`,
          c.name,
          'country',
          _p,
          d,
          -32 + c.min,
          a * smoothstep(c.min - 1, c.min - 0.3, z),
          undefined,
          c,
        );
      }
    }
    // States / provinces
    if (toggles.borders && alt > 35_000 && alt < 4_000_000) {
      const a = smoothstep(35_000, 80_000, alt) * (1 - smoothstep(2_500_000, 4_000_000, alt));
      for (const s of this.states) {
        if (z < s.rank - 2.5) continue;
        const d = place(s, 0, _p, 0);
        if (d < 0) continue;
        emit(
          `earth:state:${s.name}:${s.lat}`,
          s.name,
          'state',
          _p,
          d,
          -22 + s.rank * 0.5,
          a * 0.85,
          undefined,
          s,
        );
      }
    }
    // Cities
    if (toggles.cities && alt < 7_000_000) {
      const a = 1 - smoothstep(5_000_000, 7_000_000, alt);
      const maxDist = Math.max(60_000, alt * 6);
      for (const c of this.cities) {
        if (z < c.min - 1.2) break; // sorted by min zoom
        const d = place(c, 25, _p, 30_000);
        if (d < 0 || d > maxDist) continue;
        const pri = -28 + c.min * 1.2 - Math.log10(c.pop + 10) * 0.4 - (c.cap === 2 ? 1 : 0);
        emit(
          `earth:city:${c.name}:${c.lat}`,
          c.name,
          'city',
          _p,
          d,
          pri,
          a * smoothstep(c.min - 1.2, c.min - 0.5, z),
          undefined,
          c,
        );
      }
    }

    // OpenStreetMap: street names and neighbourhoods near the ground.
    this.osmVisible = false;
    const wantStreets = toggles.streets && alt < 3_500;
    const wantLocal = toggles.cities && alt < 6_000;
    if (wantStreets || wantLocal) {
      this.streets.request(camLon, camLat);
      if (wantLocal) {
        const a = 1 - smoothstep(4_000, 6_000, alt);
        for (const pl of this.streets.places()) {
          if (!/suburb|neighbourhood|quarter|village|town|hamlet|isolated_dwelling/.test(pl.cls)) continue;
          if (groundDistance(camLon, camLat, pl.lon, pl.lat) > 5_000) continue;
          const p = this.nearPoint(`pl:${pl.name}:${pl.lon.toFixed(4)}`, pl.lat, pl.lon);
          const d = place(p, 40, _p, 6_000);
          if (d < 0) continue;
          emit(`earth:local:${pl.name}`, pl.name, 'locality', _p, d, -30 + pl.rank * 0.2, a, undefined, p);
          this.osmVisible = true;
        }
      }
      if (wantStreets) {
        const a = 1 - smoothstep(2_500, 3_500, alt);
        const radius = Math.min(1_600, Math.max(450, alt * 3));
        for (const s of this.streets.anchors()) {
          const g = groundDistance(camLon, camLat, s.lon, s.lat);
          if (g > radius) continue;
          const p = this.nearPoint(s.key, s.lat, s.lon);
          const d = place(p, 2.5, _p, 3_000);
          if (d < 0) continue;
          const h = p.height ?? terrain ?? 0;
          geodeticToEcef(s.lat2, s.lon2, h + 2.5, _p2);
          emit(
            `earth:street:${s.key}`,
            s.name,
            'street',
            _p,
            d,
            -45 + streetRank(s.cls) * 1.5 + g / 350,
            a * (1 - smoothstep(radius * 0.75, radius, g)),
            _p2,
            p,
          );
          this.osmVisible = true;
        }
      }
    }
  }

  dispose(): void {
    this.streets.dispose();
  }
}
