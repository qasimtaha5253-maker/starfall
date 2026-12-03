/**
 * The 88 IAU constellations (scripts/build-constellations.mjs): stick figures
 * as polylines of star-catalogue indices, Latin and English names, and the
 * official boundaries as J2000 RA/Dec polylines.
 */
import { Vector3 } from 'three';
import { EQJ_TO_GAL, raDecToEquatorial } from '../engine/frames';

export interface Constellation {
  /** IAU abbreviation, e.g. "Ori". */
  id: string;
  /** Latin name, e.g. "Orion". */
  name: string;
  /** English meaning, e.g. "Hunter". */
  en: string;
  /** Stick figure: polylines of indices into the star catalogue. */
  lines: number[][];
}

export interface ConstellationData {
  v: number;
  constellations: Constellation[];
  /** Boundary edges: J2000 polylines [ra, dec, ra, dec, …] in degrees. */
  boundaries: number[][];
}

export function isConstellationData(d: unknown): d is ConstellationData {
  const x = d as ConstellationData;
  return !!x && Array.isArray(x.constellations) && Array.isArray(x.boundaries);
}

/** Figure line segments as index pairs [a, b, a, b, …], dropping stars the catalogue does not have. */
export function figureSegments(cons: Constellation[], starCount: number): Uint32Array {
  const out: number[] = [];
  for (const c of cons)
    for (const line of c.lines)
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1];
        const b = line[k];
        if (a < starCount && b < starCount && a !== b) out.push(a, b);
      }
  return new Uint32Array(out);
}

/** Distinct stars of each figure (for placing its name). */
export function figureStars(cons: Constellation[], starCount: number): Uint32Array[] {
  return cons.map((c) => new Uint32Array([...new Set(c.lines.flat())].filter((i) => i < starCount)));
}

const _v = new Vector3();

/** Boundary segments as unit vectors in galactic axes, two per segment (x, y, z, x, y, z, …). */
export function boundarySegments(boundaries: number[][]): Float32Array {
  let n = 0;
  for (const b of boundaries) n += Math.max(0, b.length / 2 - 1);
  const out = new Float32Array(n * 6);
  let o = 0;
  for (const b of boundaries) {
    for (let k = 2; k + 1 < b.length; k += 2) {
      for (const j of [k - 2, k]) {
        raDecToEquatorial(b[j], b[j + 1], 1, _v).applyMatrix3(EQJ_TO_GAL);
        out[o++] = _v.x;
        out[o++] = _v.y;
        out[o++] = _v.z;
      }
    }
  }
  return out;
}
