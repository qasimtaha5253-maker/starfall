/**
 * Builds fly-to targets for search results that are not in the bundled
 * catalogues: asteroids/comets (JPL SBDB), named objects resolved by CDS
 * Sesame, and bare RA/Dec directions.
 */
import { Vector3 } from 'three';
import type { SmallBody } from '../../api/sbdb';
import type { Universe } from '../engine/Universe';
import { EQJ_TO_ECL, raDecToEquatorial } from '../engine/frames';
import { formatDistanceString, METERS_PER_AU, METERS_PER_KM, METERS_PER_LY } from '../engine/units';
import type { Target } from '../nav/targets';
import { formatDec, formatRa } from './coords';
import { positionAt } from './kepler';
import { assumedDistance, typeName, type DistanceEstimate, type SesameResult } from './sesame';

const _p: [number, number, number] = [0, 0, 0];

export function smallBodyId(body: Pick<SmallBody, 'lookup'>): string {
  return `sbdb:${body.lookup}`;
}

export function smallBodyTarget(body: SmallBody, universe: Universe): Target {
  const el = body.elements;
  const jdNow = () => (universe.time ? universe.time.tt : 0) + 2451545.0;
  const position = (out = new Vector3()) => {
    positionAt(el, jdNow(), _p);
    return out.set(_p[0], _p[1], _p[2]).multiplyScalar(METERS_PER_AU);
  };
  const radius = (body.diameterKm ?? 1) * 500;
  const facts: Record<string, string> = {};
  if (body.orbitClass) facts['Orbit class'] = body.orbitClass;
  if (body.diameterKm) facts.Diameter = `${body.diameterKm.toLocaleString('en-US')} km`;
  if (body.H !== null) facts['Absolute magnitude (H)'] = body.H.toFixed(2);
  if (body.albedo !== null) facts.Albedo = body.albedo.toFixed(3);
  if (body.rotationHours !== null) facts['Rotation period'] = `${body.rotationHours.toFixed(2)} h`;
  facts['Perihelion (q)'] = `${el.q.toFixed(3)} AU`;
  if (el.a !== null) facts['Aphelion (Q)'] = `${(el.a * (1 + el.e)).toFixed(3)} AU`;
  facts.Eccentricity = el.e.toFixed(4);
  facts.Inclination = `${el.i.toFixed(2)}°`;
  if (el.per !== null && el.e < 1) {
    facts['Orbital period'] =
      el.per > 3650 ? `${(el.per / 365.25).toFixed(1)} years` : `${el.per.toFixed(0)} days`;
  }
  if (body.neo) facts['Near-Earth object'] = body.pha ? 'Yes — potentially hazardous' : 'Yes';
  return {
    id: smallBodyId(body),
    kind: 'smallbody',
    name: body.displayName,
    type:
      body.kind === 'comet'
        ? 'Comet'
        : body.orbitClass?.includes('Trans-Neptunian')
          ? 'Trans-Neptunian object'
          : 'Asteroid',
    wiki: body.wiki,
    position,
    radius,
    // Close enough to see the marker against its orbit and the Sun.
    viewDistance: Math.max(radius * 40, 0.04 * METERS_PER_AU),
    anchorBody: 'sun',
    distanceFromEarth: () => position().distanceTo(universe.get('earth').position),
    diameter: body.diameterKm ? body.diameterKm * METERS_PER_KM : undefined,
    facts,
    note: 'Position from JPL osculating elements (two-body propagation).',
  };
}

/** Heliocentric ecliptic metres for RA/Dec (deg) at a distance (m). */
export function skyPosition(ra: number, dec: number, meters: number, out = new Vector3()): Vector3 {
  return raDecToEquatorial(ra, dec, meters, out).applyMatrix3(EQJ_TO_ECL);
}

function slugId(prefix: string, name: string): string {
  return `${prefix}:${name.trim()}`;
}

/** Display name: the alias the user typed (e.g. "Betelgeuse") beats "* alf Ori". */
export function displayName(r: SesameResult, query: string): string {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const typed = [r.id, ...r.aliases].find((a) => a.toLowerCase() === q);
  if (typed) return typed;
  if (r.id.startsWith('* ') || r.id.startsWith('V* ') || r.id.startsWith('NAME ')) {
    const named = r.aliases.find(
      (a) => /^[A-Z][a-z]/.test(a) && !/^(HD|HIP|TYC|Gaia|2MASS|BD|SAO|GSC)\b/.test(a),
    );
    if (named) return named;
  }
  return r.id.replace(/^NAME /, '');
}

export function skyTarget(r: SesameResult, query: string, dist: DistanceEstimate | null): Target {
  const name = displayName(r, query);
  const known = dist !== null;
  const meters = dist?.meters ?? assumedDistance(r.category);
  const pos = skyPosition(r.ra, r.dec, meters);
  const dir = pos.clone().normalize();
  const facts: Record<string, string> = {
    'Right ascension': formatRa(r.ra),
    Declination: formatDec(r.dec),
  };
  if (r.morph) facts['Morphology'] = r.morph;
  if (r.spType) facts['Spectral type'] = r.spType;
  if (r.vmag !== undefined) facts['Apparent magnitude (V)'] = r.vmag.toFixed(2);
  if (r.plx !== undefined) facts.Parallax = `${r.plx} mas${r.plxErr ? ` ± ${r.plxErr}` : ''}`;
  if (r.velocity)
    facts[r.velocity.kind === 'z' ? 'Redshift' : 'Radial velocity'] =
      r.velocity.kind === 'z' ? String(r.velocity.value) : `${r.velocity.value} km/s`;
  const aka = r.aliases.filter((a) => a !== name).slice(0, 6);
  if (r.id !== name) aka.unshift(r.id);
  if (aka.length) facts['Also known as'] = [...new Set(aka)].slice(0, 6).join(', ');
  facts.Source = `${r.resolver} via CDS Sesame`;
  const size =
    r.category === 'galaxy' || r.category === 'galaxy-group' || r.category === 'quasar'
      ? 60_000 * METERS_PER_LY
      : r.category === 'nebula' || r.category === 'cluster'
        ? 30 * METERS_PER_LY
        : 0.01 * METERS_PER_LY;
  // Unknown distance: stop well short of the assumed point, looking along the line of sight.
  const viewDistance = known ? Math.min(size * 1.6, meters * 0.5) : meters * 0.25;
  return {
    id: slugId('sky', name),
    kind: 'sky',
    name,
    type: typeName(r),
    wiki: query.trim() || name,
    query,
    position: (out = new Vector3()) => out.copy(pos),
    radius: size / 2,
    viewDistance,
    anchorBody: 'sun',
    arrivalDirection: dir,
    distanceKnown: known,
    distanceFromEarth: () => meters,
    facts,
    note: known
      ? dist.method === 'parallax'
        ? `Distance from parallax: ${formatDistanceString(meters)}.`
        : `Distance from redshift (Hubble flow, H₀ = 70): ${formatDistanceString(meters)}.`
      : `Distance unknown — shown along its direction at an assumed ${formatDistanceString(meters)}.`,
  };
}

/** A bare sky direction (RA/Dec search). */
export function directionTarget(ra: number, dec: number): Target {
  const meters = 1_000 * METERS_PER_LY;
  const pos = skyPosition(ra, dec, meters);
  const name = `RA ${formatRa(ra)} Dec ${formatDec(dec)}`;
  return {
    id: `radec:${ra.toFixed(5)},${dec.toFixed(5)}`,
    kind: 'sky',
    name,
    type: 'Sky coordinates (J2000)',
    position: (out = new Vector3()) => out.copy(pos),
    radius: 0,
    viewDistance: meters * 0.25,
    anchorBody: 'sun',
    arrivalDirection: pos.clone().normalize(),
    distanceKnown: false,
    distanceFromEarth: () => meters,
    facts: { 'Right ascension': formatRa(ra), Declination: formatDec(dec) },
    note: 'A direction on the sky: no distance. Shown 1,000 light-years out along that line of sight.',
  };
}
