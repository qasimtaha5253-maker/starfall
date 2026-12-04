/**
 * Celestial coordinate grids (J2000): equatorial (RA / Dec), ecliptic
 * (λ / β) and galactic (l / b). Everything here is pure geometry: unit
 * direction vectors in the app's J2000 ecliptic frame, plus label anchors.
 */
import { Matrix3, Vector3 } from 'three';
import { EQJ_TO_ECL, GAL_TO_ECL } from '../engine/frames';

export type GridId = 'equatorial' | 'ecliptic' | 'galactic';

export const GRID_IDS: readonly GridId[] = ['equatorial', 'ecliptic', 'galactic'];

/** Grid frame → J2000 ecliptic. */
export const GRID_TO_ECL: Readonly<Record<GridId, Readonly<Matrix3>>> = {
  equatorial: EQJ_TO_ECL,
  ecliptic: new Matrix3(),
  galactic: GAL_TO_ECL,
};

export const GRID_COLORS: Readonly<Record<GridId, string>> = {
  equatorial: '#4f8fe0',
  ecliptic: '#d9a441',
  galactic: '#b47ee0',
};

/** Lines every 15° (1 h of right ascension); parallels stop short of the poles. */
const LON_STEP = 15;
const LAT_STEP = 15;
const LAT_MAX = 75;
/** Polyline resolution along a circle (degrees). */
const RES = 2;

/** Unit vector for a longitude / latitude (degrees) in a grid's frame, turned into the ecliptic frame. */
export function gridDirection(id: GridId, lonDeg: number, latDeg: number, out = new Vector3()): Vector3 {
  const lon = (lonDeg * Math.PI) / 180;
  const lat = (latDeg * Math.PI) / 180;
  const c = Math.cos(lat);
  return out.set(c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)).applyMatrix3(GRID_TO_ECL[id]);
}

function pushArc(
  out: number[],
  id: GridId,
  from: [number, number],
  to: [number, number],
  steps: number,
  v0: Vector3,
  v1: Vector3,
) {
  for (let k = 0; k < steps; k++) {
    const a = k / steps;
    const b = (k + 1) / steps;
    gridDirection(id, from[0] + (to[0] - from[0]) * a, from[1] + (to[1] - from[1]) * a, v0);
    gridDirection(id, from[0] + (to[0] - from[0]) * b, from[1] + (to[1] - from[1]) * b, v1);
    out.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z);
  }
}

/**
 * Line segments (pairs of unit vectors, ecliptic frame) of one grid: `minor`
 * meridians and parallels, and `major`, the grid's own equator (celestial
 * equator, ecliptic or galactic plane), drawn brighter.
 */
export function gridSegments(id: GridId): { minor: Float32Array; major: Float32Array } {
  const minor: number[] = [];
  const major: number[] = [];
  const a = new Vector3();
  const b = new Vector3();
  for (let lon = 0; lon < 360; lon += LON_STEP) {
    pushArc(minor, id, [lon, -LAT_MAX], [lon, LAT_MAX], (2 * LAT_MAX) / RES, a, b);
  }
  for (let lat = -LAT_MAX; lat <= LAT_MAX; lat += LAT_STEP) {
    pushArc(lat === 0 ? major : minor, id, [0, lat], [360, lat], 360 / RES, a, b);
  }
  return { minor: new Float32Array(minor), major: new Float32Array(major) };
}

export interface GridLabel {
  id: string;
  text: string;
  /** Anchor and a point a little further along its line (ecliptic unit vectors). */
  dir: Vector3;
  along: Vector3;
  /** The grid's own name (drawn a little larger). */
  name?: boolean;
}

const MINUS = '−';
const signed = (lat: number) => `${lat > 0 ? '+' : lat < 0 ? MINUS : ''}${Math.abs(lat)}°`;

const NAMES: Record<GridId, string> = {
  equatorial: 'Celestial equator',
  ecliptic: 'Ecliptic',
  galactic: 'Galactic plane',
};

/**
 * Labels: longitudes along the grid's equator (right ascension in hours),
 * latitudes along two meridians, and the equator's name four times around.
 */
export function gridLabels(id: GridId): GridLabel[] {
  const out: GridLabel[] = [];
  for (let lon = 0; lon < 360; lon += 30) {
    let text = `${lon / 15}h`;
    if (id === 'ecliptic') text = `λ ${lon}°`;
    if (id === 'galactic') text = lon === 0 ? 'Galactic centre' : `l ${lon}°`;
    out.push({
      id: `grid:${id}:lon:${lon}`,
      text,
      dir: gridDirection(id, lon, 0),
      along: gridDirection(id, lon + 1, 0),
    });
  }
  for (const lon of [0, 180]) {
    for (let lat = -LAT_MAX + LAT_STEP; lat < LAT_MAX; lat += LAT_STEP) {
      if (lat === 0) continue;
      out.push({
        id: `grid:${id}:lat:${lon}:${lat}`,
        text: signed(lat),
        dir: gridDirection(id, lon, lat),
        along: gridDirection(id, lon + 1, lat),
      });
    }
  }
  for (const lon of [52.5, 142.5, 232.5, 322.5]) {
    out.push({
      id: `grid:${id}:name:${lon}`,
      text: NAMES[id],
      dir: gridDirection(id, lon, 0),
      along: gridDirection(id, lon + 1, 0),
      name: true,
    });
  }
  return out;
}
