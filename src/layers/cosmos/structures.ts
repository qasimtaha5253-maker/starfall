/**
 * The largest structures we can name, and the observable universe itself.
 * Positions are galactic directions and distances from the literature (see
 * each entry's note); at these scales a few per cent does not show.
 */
import { Vector3 } from 'three';
import { GAL_TO_ECL } from '../../engine/frames';
import { METERS_PER_GLY, METERS_PER_LY, METERS_PER_MLY } from '../../engine/units';
import type { Target } from '../../nav/targets';

/** Comoving radius of the observable universe (particle horizon), light-years. */
export const OBSERVABLE_RADIUS_LY = 46.5e9;
/** Comoving distance to the CMB's last-scattering surface, light-years. */
export const CMB_RADIUS_LY = 45.7e9;
/** Beyond this the universe is in its dark ages: no galaxies yet (z ≳ 20). */
export const DARK_AGES_LY = 44.0e9;

export interface CosmicStructure {
  id: string;
  name: string;
  type: string;
  /** Galactic longitude / latitude (deg) of the centre, seen from the Sun. */
  l: number;
  b: number;
  /** Distance of the centre from the Sun, light-years (comoving). */
  distLy: number;
  /** Rough radius, light-years. */
  radiusLy: number;
  /** Label shown while the camera is this far from the Sun (ly). */
  labelFrom: number;
  labelTo: number;
  wiki: string;
  facts: Record<string, string>;
  note: string;
}

export const STRUCTURES: CosmicStructure[] = [
  {
    id: 'universe:local-group',
    name: 'Local Group',
    type: 'Galaxy group',
    l: 121.2,
    b: -21.6,
    distLy: 1.1e6,
    radiusLy: 5e6,
    labelFrom: 4e6,
    labelTo: 9e7,
    wiki: 'Local Group',
    facts: {
      Members: 'Milky Way, Andromeda, Triangulum and ~80 dwarf galaxies',
      Diameter: '≈ 10 million light-years',
    },
    note: 'Centre placed between the Milky Way and Andromeda (McConnachie 2012).',
  },
  {
    id: 'universe:virgo-supercluster',
    name: 'Virgo Supercluster',
    type: 'Supercluster (Local Supercluster)',
    l: 283.8,
    b: 74.5,
    distLy: 54e6,
    radiusLy: 55e6,
    labelFrom: 6e7,
    labelTo: 1.6e9,
    wiki: 'Virgo Supercluster',
    facts: {
      'Centred on': 'Virgo Cluster (≈ 54 million light-years)',
      Diameter: '≈ 110 million light-years',
      'Part of': 'Laniakea',
    },
    note: 'Centre: the Virgo Cluster around M87 (Mei et al. 2007 distance).',
  },
  {
    id: 'universe:great-attractor',
    name: 'Great Attractor',
    type: 'Gravitational anomaly',
    l: 307,
    b: 9,
    distLy: 2.0e8,
    radiusLy: 4e7,
    labelFrom: 1e8,
    labelTo: 2.2e9,
    wiki: 'Great Attractor',
    facts: {
      'Recession velocity': '≈ 4,350 km/s',
      Notes: 'Behind the Milky Way’s plane (Zone of Avoidance); the Norma Cluster lies near its core',
    },
    note: 'Position from Lynden-Bell et al. (1988): l ≈ 307°, b ≈ 9°, cz ≈ 4,350 km/s.',
  },
  {
    id: 'universe:laniakea',
    name: 'Laniakea Supercluster',
    type: 'Supercluster',
    l: 307,
    b: 9,
    distLy: 2.5e8,
    radiusLy: 2.6e8,
    labelFrom: 2.8e8,
    labelTo: 7e9,
    wiki: 'Laniakea Supercluster',
    facts: {
      Diameter: '≈ 520 million light-years',
      Mass: '≈ 10¹⁷ solar masses',
      Galaxies: '≈ 100,000',
      Name: '“Immeasurable heaven” in Hawaiian',
    },
    note: 'Defined by galaxy flows toward the Great Attractor (Tully et al. 2014, Nature 513, 71).',
  },
  {
    id: 'universe:sloan-great-wall',
    name: 'Sloan Great Wall',
    type: 'Galaxy filament',
    // RA ≈ 185°, Dec ≈ 0° → galactic
    l: 286.1,
    b: 61.8,
    distLy: 1.0e9,
    radiusLy: 6.9e8,
    labelFrom: 7e8,
    labelTo: 1.6e10,
    wiki: 'Sloan Great Wall',
    facts: {
      Length: '≈ 1.37 billion light-years',
      Redshift: 'z ≈ 0.073',
    },
    note: 'Found in SDSS data (Gott et al. 2005, ApJ 624, 463).',
  },
];

export const OBSERVABLE: CosmicStructure = {
  id: 'universe:observable',
  name: 'Observable Universe',
  type: 'Everything we can see',
  l: 0,
  b: 90,
  distLy: 0,
  radiusLy: OBSERVABLE_RADIUS_LY,
  labelFrom: 4.5e10,
  labelTo: 1e12,
  wiki: 'Observable universe',
  facts: {
    Radius: '46.5 billion light-years (comoving)',
    Diameter: '93 billion light-years',
    Age: '13.8 billion years',
    'Edge (CMB)': 'Light from 380,000 years after the Big Bang, z ≈ 1,100, now 2.725 K',
    'Galaxy positions':
      '2MRS and SDSS surveys (real); beyond them a procedural cosmic web (illustrative only)',
    'CMB map': 'Planck (ESA and the Planck Collaboration)',
  },
  note: 'Why a sphere centred on us? Light has travelled for 13.8 billion years to reach us, while space expanded underneath it, so the most distant matter whose light we can see is now about 46.5 billion light-years away — the same in every direction. Every observer, anywhere, sits at the centre of their own observable universe. Distances here are comoving (measured today).',
};

/** Galactic (l, b) in degrees → Sun-centred galactic unit vector. */
export function galacticDir(l: number, b: number, out = new Vector3()): Vector3 {
  const cl = Math.cos((l * Math.PI) / 180);
  const sl = Math.sin((l * Math.PI) / 180);
  const cb = Math.cos((b * Math.PI) / 180);
  return out.set(cb * cl, cb * sl, Math.sin((b * Math.PI) / 180));
}

/** Sun-centred galactic position, light-years. */
export function structurePositionLy(s: CosmicStructure, out = new Vector3()): Vector3 {
  return galacticDir(s.l, s.b, out).multiplyScalar(s.distLy);
}

export function structureById(id: string): CosmicStructure | null {
  if (id === OBSERVABLE.id) return OBSERVABLE;
  return STRUCTURES.find((s) => s.id === id) ?? null;
}

/** Fly-to / info-panel target for a structure. */
export function structureTarget(id: string): Target | null {
  const s = structureById(id);
  if (!s) return null;
  const pos = structurePositionLy(s).multiplyScalar(METERS_PER_LY).applyMatrix3(GAL_TO_ECL);
  const radius = s.radiusLy * METERS_PER_LY;
  const isUniverse = s === OBSERVABLE;
  return {
    id: s.id,
    kind: 'structure',
    name: s.name,
    type: s.type,
    wiki: s.wiki,
    position: (out = new Vector3()) => out.copy(pos),
    radius,
    // The whole sphere in view (portrait phones included) / the structure filling it.
    viewDistance: isUniverse ? 140 * METERS_PER_GLY : Math.max(radius * 2.6, 3 * METERS_PER_MLY),
    anchorBody: 'sun',
    distanceFromEarth: () => (isUniverse ? radius : s.distLy * METERS_PER_LY),
    diameter: radius * 2,
    facts: s.facts,
    note: s.note,
    distanceKnown: true,
  };
}
