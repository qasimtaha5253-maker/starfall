/**
 * Physical data for Solar-System bodies (curated from NASA/JPL planetary fact
 * sheets and the IAU WGCCRE reports). Positions are computed at runtime by
 * astronomy-engine (Sun, planets, Pluto, Moon, Galilean moons); other moons use
 * simple circular orbits in their parent's equatorial plane with real radii and
 * periods (orbital phase is approximate).
 */
export type BodyId =
  | 'sun'
  | 'mercury'
  | 'venus'
  | 'earth'
  | 'moon'
  | 'mars'
  | 'phobos'
  | 'deimos'
  | 'jupiter'
  | 'io'
  | 'europa'
  | 'ganymede'
  | 'callisto'
  | 'saturn'
  | 'mimas'
  | 'enceladus'
  | 'tethys'
  | 'dione'
  | 'rhea'
  | 'titan'
  | 'iapetus'
  | 'uranus'
  | 'miranda'
  | 'ariel'
  | 'umbriel'
  | 'titania'
  | 'oberon'
  | 'neptune'
  | 'triton'
  | 'pluto'
  | 'charon';

export type BodyKind = 'star' | 'planet' | 'dwarf' | 'moon';

export interface CircularOrbit {
  /** Semi-major axis, km. */
  a: number;
  /** Sidereal period, days (negative = retrograde). */
  periodDays: number;
  /** Mean longitude at J2000, degrees (approximate). */
  phase0: number;
  /** Inclination to parent equator, degrees. */
  inclination?: number;
}

export interface BodyDef {
  id: BodyId;
  name: string;
  kind: BodyKind;
  parent: BodyId | null;
  /** Equatorial radius, km. */
  radiusKm: number;
  /** Polar radius, km. */
  polarRadiusKm: number;
  /** Base colour (sRGB hex) for impostors and procedural shading. */
  color: string;
  /** Geometric albedo (for point brightness). */
  albedo: number;
  /** Simple orbit for moons not modelled by astronomy-engine. */
  orbit?: CircularOrbit;
  /** Wikipedia article title for info panels. */
  wiki: string;
  /** Key facts for info panel. */
  facts: Record<string, string>;
  /** Mass, kg (for facts and sphere-of-influence). */
  massKg: number;
}

export const BODIES: BodyDef[] = [
  {
    id: 'sun',
    name: 'Sun',
    kind: 'star',
    parent: null,
    radiusKm: 695_700,
    polarRadiusKm: 695_700,
    color: '#fff4e0',
    albedo: 1,
    massKg: 1.989e30,
    wiki: 'Sun',
    facts: { Type: 'G2V main-sequence star', 'Surface temp.': '5,772 K', Age: '4.6 billion years' },
  },
  {
    id: 'mercury',
    name: 'Mercury',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 2_440.5,
    polarRadiusKm: 2_438.3,
    color: '#9c9389',
    albedo: 0.142,
    massKg: 3.301e23,
    wiki: 'Mercury_(planet)',
    facts: { 'Orbital period': '88 days', Day: '176 Earth days', Moons: '0' },
  },
  {
    id: 'venus',
    name: 'Venus',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 6_051.8,
    polarRadiusKm: 6_051.8,
    color: '#e8d6a8',
    albedo: 0.689,
    massKg: 4.867e24,
    wiki: 'Venus',
    facts: { 'Orbital period': '225 days', 'Surface temp.': '464 °C', Moons: '0' },
  },
  {
    id: 'earth',
    name: 'Earth',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 6_378.137,
    polarRadiusKm: 6_356.752,
    color: '#4f7fbf',
    albedo: 0.434,
    massKg: 5.972e24,
    wiki: 'Earth',
    facts: { 'Orbital period': '365.256 days', 'Axial tilt': '23.44°', Moons: '1' },
  },
  {
    id: 'moon',
    name: 'Moon',
    kind: 'moon',
    parent: 'earth',
    radiusKm: 1_738.1,
    polarRadiusKm: 1_736.0,
    color: '#b8b5ae',
    albedo: 0.12,
    massKg: 7.346e22,
    wiki: 'Moon',
    facts: { 'Orbital period': '27.32 days', 'Distance from Earth': '384,400 km' },
  },
  {
    id: 'mars',
    name: 'Mars',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 3_396.2,
    polarRadiusKm: 3_376.2,
    color: '#c1603a',
    albedo: 0.17,
    massKg: 6.417e23,
    wiki: 'Mars',
    facts: { 'Orbital period': '687 days', Day: '24 h 37 m', Moons: '2' },
  },
  {
    id: 'phobos',
    name: 'Phobos',
    kind: 'moon',
    parent: 'mars',
    radiusKm: 11.27,
    polarRadiusKm: 11.27,
    color: '#7d6e60',
    albedo: 0.071,
    massKg: 1.0659e16,
    orbit: { a: 9_376, periodDays: 0.31891, phase0: 35 },
    wiki: 'Phobos_(moon)',
    facts: { 'Orbital period': '7 h 39 m' },
  },
  {
    id: 'deimos',
    name: 'Deimos',
    kind: 'moon',
    parent: 'mars',
    radiusKm: 6.2,
    polarRadiusKm: 6.2,
    color: '#8c7d6c',
    albedo: 0.068,
    massKg: 1.4762e15,
    orbit: { a: 23_463, periodDays: 1.26244, phase0: 200 },
    wiki: 'Deimos_(moon)',
    facts: { 'Orbital period': '30.3 h' },
  },
  {
    id: 'jupiter',
    name: 'Jupiter',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 71_492,
    polarRadiusKm: 66_854,
    color: '#d8b48a',
    albedo: 0.538,
    massKg: 1.898e27,
    wiki: 'Jupiter',
    facts: { 'Orbital period': '11.86 years', Day: '9 h 56 m', Moons: '95' },
  },
  {
    id: 'io',
    name: 'Io',
    kind: 'moon',
    parent: 'jupiter',
    radiusKm: 1_821.6,
    polarRadiusKm: 1_821.6,
    color: '#e3d37a',
    albedo: 0.63,
    massKg: 8.932e22,
    orbit: { a: 421_700, periodDays: 1.769138, phase0: 0 },
    wiki: 'Io_(moon)',
    facts: { 'Orbital period': '1.77 days', Feature: 'Most volcanically active body known' },
  },
  {
    id: 'europa',
    name: 'Europa',
    kind: 'moon',
    parent: 'jupiter',
    radiusKm: 1_560.8,
    polarRadiusKm: 1_560.8,
    color: '#d9cdb6',
    albedo: 0.67,
    massKg: 4.8e22,
    orbit: { a: 671_034, periodDays: 3.551181, phase0: 0 },
    wiki: 'Europa_(moon)',
    facts: { 'Orbital period': '3.55 days', Feature: 'Subsurface ocean' },
  },
  {
    id: 'ganymede',
    name: 'Ganymede',
    kind: 'moon',
    parent: 'jupiter',
    radiusKm: 2_634.1,
    polarRadiusKm: 2_634.1,
    color: '#a89f92',
    albedo: 0.43,
    massKg: 1.4819e23,
    orbit: { a: 1_070_412, periodDays: 7.154553, phase0: 0 },
    wiki: 'Ganymede_(moon)',
    facts: { 'Orbital period': '7.15 days', Feature: 'Largest moon in the Solar System' },
  },
  {
    id: 'callisto',
    name: 'Callisto',
    kind: 'moon',
    parent: 'jupiter',
    radiusKm: 2_410.3,
    polarRadiusKm: 2_410.3,
    color: '#6f675d',
    albedo: 0.22,
    massKg: 1.0759e23,
    orbit: { a: 1_882_709, periodDays: 16.689018, phase0: 0 },
    wiki: 'Callisto_(moon)',
    facts: { 'Orbital period': '16.7 days' },
  },
  {
    id: 'saturn',
    name: 'Saturn',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 60_268,
    polarRadiusKm: 54_364,
    color: '#e3cf9c',
    albedo: 0.499,
    massKg: 5.683e26,
    wiki: 'Saturn',
    facts: { 'Orbital period': '29.4 years', Day: '10 h 33 m', Moons: '274' },
  },
  {
    id: 'mimas',
    name: 'Mimas',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 198.2,
    polarRadiusKm: 198.2,
    color: '#c9c5bf',
    albedo: 0.96,
    massKg: 3.75e19,
    orbit: { a: 185_539, periodDays: 0.942422, phase0: 10 },
    wiki: 'Mimas_(moon)',
    facts: { 'Orbital period': '22.6 h', Feature: 'Herschel crater' },
  },
  {
    id: 'enceladus',
    name: 'Enceladus',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 252.1,
    polarRadiusKm: 252.1,
    color: '#f4f6f8',
    albedo: 1.375,
    massKg: 1.08e20,
    orbit: { a: 237_948, periodDays: 1.370218, phase0: 80 },
    wiki: 'Enceladus',
    facts: { 'Orbital period': '1.37 days', Feature: 'Water-ice geysers' },
  },
  {
    id: 'tethys',
    name: 'Tethys',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 531.1,
    polarRadiusKm: 531.1,
    color: '#e8e6e1',
    albedo: 1.229,
    massKg: 6.17e20,
    orbit: { a: 294_619, periodDays: 1.887802, phase0: 150 },
    wiki: 'Tethys_(moon)',
    facts: { 'Orbital period': '1.89 days' },
  },
  {
    id: 'dione',
    name: 'Dione',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 561.4,
    polarRadiusKm: 561.4,
    color: '#dcd9d3',
    albedo: 0.998,
    massKg: 1.095e21,
    orbit: { a: 377_396, periodDays: 2.736915, phase0: 230 },
    wiki: 'Dione_(moon)',
    facts: { 'Orbital period': '2.74 days' },
  },
  {
    id: 'rhea',
    name: 'Rhea',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 763.8,
    polarRadiusKm: 763.8,
    color: '#d3d0ca',
    albedo: 0.949,
    massKg: 2.307e21,
    orbit: { a: 527_108, periodDays: 4.518212, phase0: 300 },
    wiki: 'Rhea_(moon)',
    facts: { 'Orbital period': '4.52 days' },
  },
  {
    id: 'titan',
    name: 'Titan',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 2_574.7,
    polarRadiusKm: 2_574.7,
    color: '#d9a650',
    albedo: 0.22,
    massKg: 1.3452e23,
    orbit: { a: 1_221_870, periodDays: 15.945, phase0: 120 },
    wiki: 'Titan_(moon)',
    facts: { 'Orbital period': '15.9 days', Feature: 'Thick nitrogen atmosphere, methane lakes' },
  },
  {
    id: 'iapetus',
    name: 'Iapetus',
    kind: 'moon',
    parent: 'saturn',
    radiusKm: 734.5,
    polarRadiusKm: 734.5,
    color: '#9a8f80',
    albedo: 0.6,
    massKg: 1.8056e21,
    orbit: { a: 3_560_820, periodDays: 79.3215, phase0: 60, inclination: 15.47 },
    wiki: 'Iapetus_(moon)',
    facts: { 'Orbital period': '79.3 days', Feature: 'Two-tone surface' },
  },
  {
    id: 'uranus',
    name: 'Uranus',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 25_559,
    polarRadiusKm: 24_973,
    color: '#a6d8e0',
    albedo: 0.488,
    massKg: 8.681e25,
    wiki: 'Uranus',
    facts: { 'Orbital period': '84 years', 'Axial tilt': '97.8°', Moons: '28' },
  },
  {
    id: 'miranda',
    name: 'Miranda',
    kind: 'moon',
    parent: 'uranus',
    radiusKm: 235.8,
    polarRadiusKm: 235.8,
    color: '#b9b6b1',
    albedo: 0.32,
    massKg: 6.4e19,
    orbit: { a: 129_390, periodDays: 1.413479, phase0: 20 },
    wiki: 'Miranda_(moon)',
    facts: { 'Orbital period': '1.41 days' },
  },
  {
    id: 'ariel',
    name: 'Ariel',
    kind: 'moon',
    parent: 'uranus',
    radiusKm: 578.9,
    polarRadiusKm: 578.9,
    color: '#c4c1bb',
    albedo: 0.53,
    massKg: 1.25e21,
    orbit: { a: 191_020, periodDays: 2.520379, phase0: 110 },
    wiki: 'Ariel_(moon)',
    facts: { 'Orbital period': '2.52 days' },
  },
  {
    id: 'umbriel',
    name: 'Umbriel',
    kind: 'moon',
    parent: 'uranus',
    radiusKm: 584.7,
    polarRadiusKm: 584.7,
    color: '#7f7c78',
    albedo: 0.26,
    massKg: 1.28e21,
    orbit: { a: 266_000, periodDays: 4.144177, phase0: 190 },
    wiki: 'Umbriel_(moon)',
    facts: { 'Orbital period': '4.14 days' },
  },
  {
    id: 'titania',
    name: 'Titania',
    kind: 'moon',
    parent: 'uranus',
    radiusKm: 788.4,
    polarRadiusKm: 788.4,
    color: '#b5aca3',
    albedo: 0.35,
    massKg: 3.4e21,
    orbit: { a: 435_910, periodDays: 8.705872, phase0: 260 },
    wiki: 'Titania_(moon)',
    facts: { 'Orbital period': '8.71 days', Feature: 'Largest moon of Uranus' },
  },
  {
    id: 'oberon',
    name: 'Oberon',
    kind: 'moon',
    parent: 'uranus',
    radiusKm: 761.4,
    polarRadiusKm: 761.4,
    color: '#a39a92',
    albedo: 0.31,
    massKg: 3.08e21,
    orbit: { a: 583_520, periodDays: 13.463239, phase0: 330 },
    wiki: 'Oberon_(moon)',
    facts: { 'Orbital period': '13.5 days' },
  },
  {
    id: 'neptune',
    name: 'Neptune',
    kind: 'planet',
    parent: 'sun',
    radiusKm: 24_764,
    polarRadiusKm: 24_341,
    color: '#4b70dd',
    albedo: 0.442,
    massKg: 1.024e26,
    wiki: 'Neptune',
    facts: { 'Orbital period': '164.8 years', 'Wind speed': 'up to 2,100 km/h', Moons: '16' },
  },
  {
    id: 'triton',
    name: 'Triton',
    kind: 'moon',
    parent: 'neptune',
    radiusKm: 1_353.4,
    polarRadiusKm: 1_353.4,
    color: '#d6c9c0',
    albedo: 0.76,
    massKg: 2.14e22,
    orbit: { a: 354_759, periodDays: -5.876854, phase0: 45, inclination: 23 },
    wiki: 'Triton_(moon)',
    facts: { 'Orbital period': '5.88 days (retrograde)', Feature: 'Nitrogen geysers' },
  },
  {
    id: 'pluto',
    name: 'Pluto',
    kind: 'dwarf',
    parent: 'sun',
    radiusKm: 1_188.3,
    polarRadiusKm: 1_188.3,
    color: '#cdb59a',
    albedo: 0.52,
    massKg: 1.303e22,
    wiki: 'Pluto',
    facts: { 'Orbital period': '248 years', Feature: 'Sputnik Planitia nitrogen glacier', Moons: '5' },
  },
  {
    id: 'charon',
    name: 'Charon',
    kind: 'moon',
    parent: 'pluto',
    radiusKm: 606,
    polarRadiusKm: 606,
    color: '#a29d97',
    albedo: 0.41,
    massKg: 1.586e21,
    orbit: { a: 19_591, periodDays: 6.387221, phase0: 0 },
    wiki: 'Charon_(moon)',
    facts: { 'Orbital period': '6.39 days' },
  },
];

export const BODY_BY_ID: ReadonlyMap<BodyId, BodyDef> = new Map(BODIES.map((b) => [b.id, b]));

export function getBody(id: BodyId): BodyDef {
  const b = BODY_BY_ID.get(id);
  if (!b) throw new Error(`Unknown body ${id}`);
  return b;
}
