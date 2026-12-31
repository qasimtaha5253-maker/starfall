import { Vector3 } from 'three';
import type { BodyId } from '../data/bodies';
import type { NamedStar, StarCatalog } from '../data/stars';
import { starPositionAt } from '../data/starMotion';
import {
  SUN_RADIUS_M,
  exoHostId,
  exoPlanetId,
  hostAliases,
  inclinationDeg,
  meanAnomaly,
  orbitNormalSky,
  orbitPositionSky,
  periodDays,
  planetClass,
  planetLetter,
  planetRadiusM,
  semiMajorAxisAU,
  skyBasisEcliptic,
  planetAliases,
  type ExoHost,
  type ExoPlanet,
  type ExoplanetCatalog,
} from '../data/exoplanets';
import {
  orbitSummary,
  segmentAt,
  craftTargetId,
  SPACECRAFT,
  spacecraftInfo,
  type SpacecraftEphemeris,
  type SpacecraftId,
} from '../data/spacecraft';
import type { GalaxyRecord } from '../layers/extragalactic/ExtragalacticLayer';
import type { NotableObject } from '../layers/galaxy/GalaxyLayer';
import type { Universe } from '../engine/Universe';
import {
  SUN_GALACTIC_LY,
  enuToEcefMatrix,
  EQJ_TO_ECL,
  galacticLyToEclipticMeters,
  geodeticToEcef,
  raDecToEquatorial,
} from '../engine/frames';
import { METERS_PER_AU, METERS_PER_LY, METERS_PER_MLY, METERS_PER_PC } from '../engine/units';
import { slugify } from '../state/deeplink';
import { OBSERVABLE, STRUCTURES, structureTarget } from '../layers/cosmos/structures';
import {
  stellarRadius,
  temperatureFromColor,
  temperatureFromSpectralType,
} from '../layers/closeup/starPhysics';

export type TargetKind =
  | 'body'
  | 'star'
  | 'galaxy'
  | 'object'
  | 'place'
  | 'smallbody'
  | 'sky'
  | 'structure'
  | 'exoplanet'
  | 'spacecraft';

/** A geodetic Earth view (deep links, places search, tours). */
export interface EarthPlace {
  lat: number;
  lon: number;
  /** Camera height above the ellipsoid (m). */
  alt: number;
  /** Degrees from north (default 0). */
  heading?: number;
  /** Degrees, −90 = straight down (default −35). */
  pitch?: number;
  /**
   * Terrain height (m above the ellipsoid) at the place, refined from the 3D
   * tiles as the camera approaches (0 until known).
   */
  ground?: number;
  /**
   * When set, `alt` is the camera's own height above the ellipsoid and the
   * target is the exact camera pose (deep links / bookmarks) rather than a
   * point on the ground to look at.
   */
  exactCamera?: boolean;
}

/** Everything the UI and navigation need to know about an object. */
export interface Target {
  id: string;
  kind: TargetKind;
  name: string;
  /** Short type line, e.g. "Gas giant", "Spiral galaxy". */
  type: string;
  /** Wikipedia article title for the info panel. */
  wiki?: string;
  /** Heliocentric J2000-ecliptic position (m), evaluated now. */
  position(out?: Vector3): Vector3;
  /** Physical radius (m), 0 for points. */
  radius: number;
  /** Comfortable viewing distance from the centre (m). */
  viewDistance: number;
  /** Body to anchor to on arrival. */
  anchorBody: BodyId;
  /** Unit normal of a disc (galaxies) in ecliptic axes, to choose a nice viewing angle. */
  discNormal?: Vector3;
  /** Distance from Earth (m) for the info panel. */
  distanceFromEarth(): number;
  /** Size in metres (diameter) for the info panel, if meaningful. */
  diameter?: number;
  facts: Record<string, string>;
  place?: EarthPlace;
  /** Camera look direction (ecliptic, unit) on arrival; default: along the approach. */
  arrivalDirection?: Vector3;
  /** False when the object's distance is unknown and an assumed one is used. */
  distanceKnown?: boolean;
  /** Extra line for the info panel (e.g. how the distance was estimated). */
  note?: string;
  /** Search text that found it (used as a Wikipedia title fallback). */
  query?: string;
  /** Exoplanets: the id of the host system's target (its star is drawn in close-up). */
  host?: string;
  /** Stars: effective temperature and catalogue index, for the 3D close-up. */
  star?: { teff: number; catalogIndex?: number };
}

const BODY_TYPES: Record<string, string> = {
  star: 'Star (G2V)',
  planet: 'Planet',
  dwarf: 'Dwarf planet',
  moon: 'Moon',
};

const GALAXY_TYPE_NAMES: Record<string, string> = {
  E: 'Elliptical galaxy',
  S0: 'Lenticular galaxy',
  dE: 'Dwarf elliptical galaxy',
  dSph: 'Dwarf spheroidal galaxy',
  Irr: 'Irregular galaxy',
  SBm: 'Magellanic barred spiral',
};

function galaxyTypeName(t: string): string {
  if (GALAXY_TYPE_NAMES[t]) return GALAXY_TYPE_NAMES[t];
  if (t.startsWith('SB')) return `Barred spiral galaxy (${t})`;
  if (t.startsWith('S')) return `Spiral galaxy (${t})`;
  return 'Galaxy';
}

const OBJECT_TYPE_NAMES: Record<NotableObject['kind'], string> = {
  emission: 'Emission nebula',
  'open-cluster': 'Open star cluster',
  snr: 'Supernova remnant',
  planetary: 'Planetary nebula',
  dark: 'Dark nebula',
  globular: 'Globular cluster',
  'black-hole': 'Supermassive black hole',
};

/** Spectral class letter → description. */
function spectralName(s: string): string {
  const c = s.trim().charAt(0).toUpperCase();
  const map: Record<string, string> = {
    O: 'Blue O-type star',
    B: 'Blue-white B-type star',
    A: 'White A-type star',
    F: 'Yellow-white F-type star',
    G: 'Yellow G-type star',
    K: 'Orange K-type star',
    M: 'Red M-type star',
  };
  return map[c] ?? 'Star';
}

/** Data sources the registry draws from (filled as catalogues load). */
export interface TargetSources {
  universe: Universe;
  stars: StarCatalog | null;
  galaxies: GalaxyRecord[];
  objects: NotableObject[];
  /** The stars' epoch: years since J2000.0 (stars move with their space velocities). */
  starYears?: () => number;
  /** NASA Exoplanet Archive systems, once loaded. */
  exoplanets?: ExoplanetCatalog | null;
  /** Spacecraft trajectories and element sets, once loaded. */
  spacecraft?: SpacecraftEphemeris | null;
}

/**
 * Resolves string ids ("body:mars", "star:12", "galaxy:3", "object:0",
 * "place:48.858,2.294,600,0,-30;Eiffel Tower") to live {@link Target}s.
 */
export class TargetRegistry {
  /** Targets created at run time (search results: asteroids, SIMBAD objects, coordinates). */
  private readonly dynamic = new Map<string, Target>();

  constructor(private readonly src: TargetSources) {}

  /** Registers (or replaces) a run-time target; returns its id. */
  register(target: Target): string {
    this.dynamic.set(target.id, target);
    return target.id;
  }

  /** Run-time targets, in registration order. */
  dynamicTargets(): IterableIterator<Target> {
    return this.dynamic.values();
  }

  private earthDistance(p: Vector3): number {
    return p.distanceTo(this.src.universe.get('earth').position);
  }

  resolve(id: string): Target | null {
    const dyn = this.dynamic.get(id);
    if (dyn) return dyn;
    const [kind, rest] = splitId(id);
    switch (kind) {
      case 'body':
        return this.body(rest as BodyId);
      case 'star':
        return this.star(Number(rest));
      case 'galaxy':
        return rest === 'milky-way' ? this.galaxy(0) : this.galaxy(Number(rest));
      case 'object':
        return this.object(Number(rest));
      case 'place':
        return this.place(rest);
      case 'view':
        return this.view(rest);
      case 'universe':
        return structureTarget(id);
      case 'exo':
        return this.exo(rest);
      case 'craft':
        return this.craft(rest);
      default:
        return null;
    }
  }

  /** "craft:iss", "craft:voyager-1"… */
  private craft(rest: string): Target | null {
    const info = spacecraftInfo(rest);
    const eph = this.src.spacecraft;
    const u = this.src.universe;
    if (!info || !eph?.has(info.id) || !u.time) return null;
    const id = info.id as SpacecraftId;
    const position = (out = new Vector3()) => {
      eph.positionOrNearest(id, u.time!, u.get('earth'), out);
      return out;
    };
    const facts: Record<string, string> = { ...info.facts };
    const here = new Vector3();
    const vel = new Vector3();
    const now = eph.position(id, u.time, u.get('earth'), here, vel);
    const o = eph.orbiter(id);
    const fmtDate = (d: Date) =>
      d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    let note = info.note ? `${info.note} ` : '';
    if (o) {
      const orb = orbitSummary(o);
      facts.Orbit = `${Math.round(orb.perigeeKm)}–${Math.round(orb.apogeeKm)} km above Earth`;
      facts['Orbital period'] = `${orb.periodMin.toFixed(1)} min`;
      facts.Inclination = `${orb.inclinationDeg.toFixed(1)}°`;
      facts.Speed = `${orb.speedKmS.toFixed(2)} km/s`;
      const epoch = new Date((o.epochJd - 2440587.5) * 86_400_000);
      note += `Position from CelesTrak's orbital elements of ${fmtDate(epoch)}, propagated with SGP4; shown within 45 days of that date.`;
    } else {
      const cov = eph.coverage(id);
      if (now) {
        const sunDist = here.length();
        if (sunDist > 3 * METERS_PER_AU)
          facts['Distance from the Sun'] = `${fmtSig(sunDist / METERS_PER_AU)} AU`;
        // Velocity is relative to the segment's centre (Gaia's later path is heliocentric).
        const tr = eph.track(id);
        const centre = tr ? segmentAt(tr, u.time.tt)?.c : undefined;
        facts.Speed = `${fmtSig(vel.length() / 1000)} km/s (relative to ${centre === 'earth' ? 'Earth' : 'the Sun'})`;
      }
      if (cov) note += `Trajectory from JPL Horizons, ${cov[0].getUTCFullYear()}–${cov[1].getUTCFullYear()}.`;
    }
    if (!now) note += ' Not shown at the date you are viewing: there is no position for it then.';
    // Orbiters: arrive from the sunlit side, looking a little toward Earth.
    // Others: from about 55° off the Sun line so the model's shape shows.
    const toEarth = u.get('earth').position.clone().sub(here).normalize();
    const antiSun = here.clone().normalize();
    let arrival: Vector3;
    if (o) arrival = antiSun.multiplyScalar(0.55).addScaledVector(toEarth, 0.45).normalize();
    else {
      const north = new Vector3(0, 0, 1).addScaledVector(antiSun, -antiSun.z);
      if (north.lengthSq() < 1e-6) north.set(1, 0, 0);
      north.normalize();
      // Camera on the cold side for the L2 telescopes, else on the sunlit side.
      const side = id === 'jwst' || id === 'gaia' ? antiSun.clone() : antiSun.clone().negate();
      const offset = side.multiplyScalar(Math.cos(0.96)).addScaledVector(north, Math.sin(0.96));
      arrival = offset.negate();
    }
    return {
      id: `craft:${id}`,
      kind: 'spacecraft',
      name: info.name,
      type: info.type,
      wiki: info.wiki,
      position,
      radius: info.radius,
      viewDistance: info.radius * 3.4,
      anchorBody: id === 'voyager-1' || id === 'voyager-2' ? 'sun' : 'earth',
      arrivalDirection: arrival,
      distanceFromEarth: () => position(new Vector3()).distanceTo(u.get('earth').position),
      facts,
      note: note.trim(),
    };
  }

  private body(id: BodyId): Target | null {
    const u = this.src.universe;
    const s = u.byId.get(id);
    if (!s) return null;
    const def = s.def;
    return {
      id: `body:${id}`,
      kind: 'body',
      name: def.name,
      type: id === 'sun' ? BODY_TYPES.star : (BODY_TYPES[def.kind] ?? 'Body'),
      wiki: def.wiki,
      position: (out = new Vector3()) => out.copy(u.get(id).position),
      radius: s.radius,
      viewDistance: s.radius * (id === 'saturn' ? 5.5 : 3.2),
      anchorBody: id,
      distanceFromEarth: () => (id === 'earth' ? 0 : this.earthDistance(u.get(id).position)),
      diameter: s.radius * 2,
      facts: {
        Radius: `${Math.round(def.radiusKm).toLocaleString('en-US')} km`,
        Mass: `${def.massKg.toExponential(3).replace('e+', ' × 10^')} kg`,
        ...def.facts,
      },
    };
  }

  private exoIndex: { cat: ExoplanetCatalog; byName: Map<string, ExoHost> } | null = null;

  /** An exoplanet host by name. */
  exoHost(name: string): ExoHost | null {
    const cat = this.src.exoplanets;
    if (!cat) return null;
    if (this.exoIndex?.cat !== cat) this.exoIndex = { cat, byName: new Map(cat.hosts.map((h) => [h.n, h])) };
    return this.exoIndex.byName.get(name) ?? null;
  }

  /** Heliocentric J2000-ecliptic position (m) of an exoplanet host now (moving with its star when catalogued). */
  exoHostPosition(host: ExoHost, out = new Vector3()): Vector3 {
    const cat = this.src.stars;
    if (host.i >= 0 && cat && host.i < cat.count) {
      const years = this.src.starYears?.() ?? 0;
      return galacticLyToEclipticMeters(starPositionAt(cat, host.i, years, out).add(SUN_GALACTIC_LY), out);
    }
    return skyHelio(host.ra, host.dec, host.d * METERS_PER_PC, out);
  }

  /** "exo:TRAPPIST-1" (the system, centred on its star) or "exo:TRAPPIST-1/e" (a planet). */
  private exo(rest: string): Target | null {
    const slash = rest.lastIndexOf('/');
    const host = this.exoHost(slash < 0 ? rest : rest.slice(0, slash)) ?? this.exoHost(rest);
    if (!host) return null;
    if (slash < 0 || this.exoHost(rest)) return this.exoSystem(host);
    const letter = rest.slice(slash + 1);
    const p = host.p.find((x) => planetLetter(host, x) === letter);
    return p ? this.exoPlanet(host, p) : null;
  }

  private exoSystem(host: ExoHost): Target {
    const teff = host.t ?? temperatureFromSpectralType(host.s) ?? 5_000;
    const radius = (host.r ?? 1) * SUN_RADIUS_M;
    const extentAU = Math.max(...host.p.map((p) => semiMajorAxisAU(p, host) ?? 0), 0.02);
    const facts: Record<string, string> = {
      Planets: `${host.p.length} known: ${host.p.map((p) => planetLetter(host, p)).join(', ')}`,
    };
    if (host.s) facts['Spectral type'] = host.s;
    facts.Temperature = `${Math.round(teff).toLocaleString('en-US')} K${host.t ? '' : ' (est.)'}`;
    if (host.r) facts.Radius = `${fmtSig(host.r)} × Sun`;
    if (host.m) facts.Mass = `${fmtSig(host.m)} × Sun`;
    if (host.v !== undefined) facts['Apparent magnitude (V)'] = host.v.toFixed(2);
    const aliases = hostAliases(host.n);
    if (aliases.length) facts['Also known as'] = aliases.join(', ');
    return {
      id: exoHostId(host),
      kind: 'star',
      name: host.n,
      type: `Planetary system${host.s ? ` · ${spectralName(host.s)}` : ''}`,
      wiki: aliases[0] ?? host.n,
      position: (out = new Vector3()) => this.exoHostPosition(host, out),
      radius,
      // Far enough to take in the whole system.
      viewDistance: Math.max(radius * 40, extentAU * METERS_PER_AU * 2.6),
      anchorBody: 'sun',
      star: { teff, catalogIndex: host.i >= 0 ? host.i : undefined },
      // Arrive above the orbits (an edge-on system would otherwise be a single line).
      discNormal: (() => {
        const b = skyBasisEcliptic(host.ra, host.dec);
        const n = orbitNormalSky(host.p[0]);
        return new Vector3()
          .addScaledVector(b.north, n.x)
          .addScaledVector(b.east, n.y)
          .addScaledVector(b.toSun, n.z)
          .normalize();
      })(),
      distanceFromEarth: () => this.exoHostPosition(host, _exoTmp).length(),
      facts,
      note: `Planets: NASA Exoplanet Archive (${this.src.exoplanets?.updated ?? ''}).${host.i < 0 ? ' This star is too faint for the star catalogue: its position comes from the archive.' : ''}`,
    };
  }

  private exoPlanet(host: ExoHost, p: ExoPlanet): Target {
    const universe = this.src.universe;
    const jd = () => (universe.time ? universe.time.tt : 0) + 2451545.0;
    const basis = skyBasisEcliptic(host.ra, host.dec);
    const position = (out = new Vector3()) => {
      this.exoHostPosition(host, out);
      const o = orbitPositionSky(p, host, jd(), _exoTmp);
      return out
        .addScaledVector(basis.north, o.x * METERS_PER_AU)
        .addScaledVector(basis.east, o.y * METERS_PER_AU)
        .addScaledVector(basis.toSun, o.z * METERS_PER_AU);
    };
    const radius = planetRadiusM(p);
    const facts: Record<string, string> = {};
    const R = p.R;
    facts.Radius =
      R !== undefined
        ? `${fmtSig(R)} × Earth${R > 4 ? ` (${fmtSig(R / 11.209)} × Jupiter)` : ''}`
        : `≈ ${fmtSig(radius / 6.371e6)} × Earth (estimated from mass)`;
    if (p.M !== undefined) {
      const how =
        p.mp === 'Msini' ? ' (minimum, M sin i)' : p.mp?.startsWith('M-R') ? ' (estimated from radius)' : '';
      facts.Mass = `${fmtSig(p.M)} × Earth${p.M > 50 ? ` (${fmtSig(p.M / 317.83)} × Jupiter)` : ''}${how}`;
    }
    const P = periodDays(p, host);
    if (P)
      facts['Orbital period'] =
        P < 2 ? `${fmtSig(P * 24)} hours` : P > 730 ? `${fmtSig(P / 365.25)} years` : `${fmtSig(P)} days`;
    const a = semiMajorAxisAU(p, host);
    if (a) facts['Orbit size (semi-major axis)'] = `${fmtSig(a)} AU${p.a ? '' : ' (from the period)'}`;
    if (p.e !== undefined) facts.Eccentricity = p.e.toFixed(3);
    const inc = inclinationDeg(p);
    facts['Inclination to our line of sight'] = `${inc.deg.toFixed(1)}°${inc.assumed ? ' (assumed)' : ''}`;
    if (p.T !== undefined)
      facts['Equilibrium temperature'] = `${Math.round(p.T)} K (${Math.round(p.T - 273.15)} °C)`;
    if (p.S !== undefined) facts['Starlight received'] = `${fmtSig(p.S)} × Earth`;
    if (p.dm) facts['Discovery'] = `${p.dm}${p.y ? `, ${p.y}` : ''}`;
    if (p.f) facts['Discovered by'] = p.f;
    facts['Host star'] = `${host.n}${host.s ? ` (${host.s})` : ''}`;
    const phaseKnown = meanAnomaly(p, host, 2451545).known;
    return {
      id: exoPlanetId(host, p),
      kind: 'exoplanet',
      name: p.n,
      type: planetClass(p),
      wiki: p.n,
      position,
      radius,
      viewDistance: radius * 6,
      anchorBody: 'sun',
      host: exoHostId(host),
      distanceFromEarth: () => this.exoHostPosition(host, _exoTmp2).length(),
      diameter: radius * 2,
      facts,
      note:
        'Orbit from the NASA Exoplanet Archive. The orbit’s orientation around our line of sight is not measured and is assumed' +
        (phaseKnown
          ? '; the position follows the measured transit times.'
          : '; with no transit time, where the planet is along its orbit is illustrative.'),
    };
  }

  private star(i: number): Target | null {
    const cat = this.src.stars;
    if (!cat || !(i >= 0 && i < cat.count)) return null;
    const named: NamedStar | undefined = cat.names.find((n) => n.i === i);
    // Where the star is at the current epoch (it moves with its space velocity).
    const years = this.src.starYears ?? (() => 0);
    const gal = new Vector3();
    const at = () => starPositionAt(cat, i, years(), gal).add(SUN_GALACTIC_LY);
    const distLy = () => at().distanceTo(SUN_GALACTIC_LY);
    const absMag = cat.absMag[i];
    const lum = Math.pow(10, -0.4 * (absMag - 4.83));
    // Radius from luminosity and temperature (spectral type when named, else the catalogue colour).
    const teff =
      temperatureFromSpectralType(named?.s) ??
      temperatureFromColor(cat.colors[i * 3], cat.colors[i * 3 + 1], cat.colors[i * 3 + 2]);
    const radius = stellarRadius(absMag, teff);
    return {
      id: `star:${i}`,
      kind: 'star',
      name: named?.n ?? `HYG star #${i}`,
      type: named ? spectralName(named.s) : 'Star',
      wiki: named ? starWiki(named) : undefined,
      position: (out = new Vector3()) => galacticLyToEclipticMeters(at(), out),
      radius,
      // Close enough that the star shows as a disc (~1.5° across), not a point.
      viewDistance: Math.max(radius * 40, 0.05 * METERS_PER_AU),
      anchorBody: 'sun',
      star: { teff, catalogIndex: i },
      distanceFromEarth: () => distLy() * METERS_PER_LY,
      ...((cat.flags[i] & 8) !== 0
        ? {
            note: 'Its Hipparcos parallax is unusable, so the distance is estimated from the spectral type and brightness.',
          }
        : {}),
      facts: {
        ...(named?.d ? { Designation: named.d } : {}),
        ...(named?.s ? { 'Spectral type': named.s } : {}),
        'Absolute magnitude': absMag.toFixed(2),
        ...(named ? { 'Apparent magnitude': named.m.toFixed(2) } : {}),
        Luminosity: `${lum < 10 ? lum.toFixed(2) : Math.round(lum).toLocaleString('en-US')} × Sun (visual)`,
        'Temperature (est.)': `${Math.round(teff / 50) * 50} K`,
        'Radius (est.)': `${(radius / 6.957e8).toFixed(radius < 7e9 ? 2 : 0)} × Sun`,
        ...motionFacts(cat, i),
      },
    };
  }

  private galaxy(i: number): Target | null {
    const g = this.src.galaxies[i];
    if (!g || !g.position) return null;
    const galLy = g.position.clone().multiplyScalar(1e6);
    const pos = galacticLyToEclipticMeters(galLy);
    const diam = g.diamKly * 1e3 * METERS_PER_LY;
    const normal = new Vector3(0, 0, 1).applyQuaternion(g.quaternion!);
    const sunToEcl = galacticLyToEclipticMeters(SUN_GALACTIC_LY.clone().add(normal)).sub(
      galacticLyToEclipticMeters(SUN_GALACTIC_LY.clone()),
    );
    return {
      id: g.self ? 'galaxy:milky-way' : `galaxy:${i}`,
      kind: 'galaxy',
      name: g.name,
      type: galaxyTypeName(g.type),
      wiki: g.wiki,
      position: (out = new Vector3()) => out.copy(pos),
      radius: diam / 2,
      viewDistance: diam * 1.25,
      anchorBody: 'sun',
      discNormal: sunToEcl.normalize(),
      distanceFromEarth: () => (g.self ? 26_670 * METERS_PER_LY : g.distMly * METERS_PER_MLY),
      diameter: diam,
      facts: {
        Type: g.type,
        Group: g.group,
        Diameter: `${Math.round(g.diamKly).toLocaleString('en-US')} kly`,
        'Absolute magnitude': g.mv.toFixed(1),
        ...(g.aliases.length ? { 'Also known as': g.aliases.join(', ') } : {}),
      },
    };
  }

  private object(i: number): Target | null {
    const o = this.src.objects[i];
    if (!o || !o.position) return null;
    const pos = galacticLyToEclipticMeters(o.position);
    const size = Math.max(o.sizeLy, 0.002) * METERS_PER_LY;
    return {
      id: `object:${i}`,
      kind: 'object',
      name: o.name,
      type: OBJECT_TYPE_NAMES[o.kind],
      wiki: o.wiki,
      position: (out = new Vector3()) => out.copy(pos),
      radius: size / 2,
      viewDistance: o.kind === 'black-hole' ? 0.05 * METERS_PER_LY : size * 1.6,
      anchorBody: 'sun',
      distanceFromEarth: () => o.distLy * METERS_PER_LY,
      diameter: o.kind === 'black-hole' ? undefined : size,
      facts: {
        Size: o.kind === 'black-hole' ? '4.3 million solar masses' : `${o.sizeLy} ly across`,
        ...(o.aliases.length ? { 'Also known as': o.aliases.join(', ') } : {}),
      },
    };
  }

  private place(spec: string): Target | null {
    const p = parsePlaceSpec(spec);
    if (!p) return null;
    const u = this.src.universe;
    const pl = p.place;
    const ecef = new Vector3();
    return {
      id: `place:${spec}`,
      kind: 'place',
      name: p.name ?? `${pl.lat.toFixed(4)}°, ${pl.lon.toFixed(4)}°`,
      type: 'Place on Earth',
      wiki: p.name,
      position: (out = new Vector3()) => {
        const earth = u.get('earth');
        geodeticToEcef(pl.lat, pl.lon, pl.ground ?? 0, ecef);
        return out.copy(ecef).applyMatrix3(earth.rotation).add(earth.position);
      },
      radius: 0,
      viewDistance: pl.alt,
      anchorBody: 'earth',
      distanceFromEarth: () => 0,
      facts: {
        Latitude: `${pl.lat.toFixed(4)}°`,
        Longitude: `${pl.lon.toFixed(4)}°`,
      },
      place: pl,
    };
  }

  /**
   * "view:lat,lon,alt,heading,pitch[;Name]" — an exact Earth camera pose
   * (camera height above the ellipsoid, heading, pitch), used by deep links
   * and bookmarks. The target point sits `d` ahead of the camera so a fly-to
   * ends exactly at the pose.
   */
  private view(spec: string): Target | null {
    const p = parsePlaceSpec(spec);
    if (!p) return null;
    const u = this.src.universe;
    const pl: EarthPlace = { ...p.place, exactCamera: true };
    const { east, north, up } = placeBasis(pl);
    const h = ((pl.heading ?? 0) * Math.PI) / 180;
    const pt = ((pl.pitch ?? -35) * Math.PI) / 180;
    const fwd = north
      .multiplyScalar(Math.cos(h) * Math.cos(pt))
      .addScaledVector(east, Math.sin(h) * Math.cos(pt))
      .addScaledVector(up, Math.sin(pt));
    const d = Math.min(Math.max(pl.alt * 0.5, 50), 2_000_000);
    const focus = geodeticToEcef(pl.lat, pl.lon, pl.alt).addScaledVector(fwd, d);
    return {
      id: `view:${spec}`,
      kind: 'place',
      name: p.name ?? `${pl.lat.toFixed(4)}°, ${pl.lon.toFixed(4)}°`,
      type: 'Saved view',
      position: (out = new Vector3()) => {
        const earth = u.get('earth');
        return out.copy(focus).applyMatrix3(earth.rotation).add(earth.position);
      },
      radius: 0,
      viewDistance: d,
      anchorBody: 'earth',
      distanceFromEarth: () => 0,
      facts: {
        Latitude: `${pl.lat.toFixed(4)}°`,
        Longitude: `${pl.lon.toFixed(4)}°`,
      },
      place: pl,
    };
  }

  /**
   * Finds an object by URL slug ("mars", "andromeda", "sirius", "trappist-1-e",
   * "voyager-1"). Returns its target id, or null.
   */
  findBySlug(slug: string, includeDynamic = true): string | null {
    const u = this.src.universe;
    for (const b of u.bodies)
      if (slugify(b.def.name) === slug || b.def.id === slug) return `body:${b.def.id}`;
    const gal = this.src.galaxies;
    for (let i = 0; i < gal.length; i++) {
      const g = gal[i];
      const name = slugify(g.name);
      if (name === slug || name === `${slug}-galaxy` || g.aliases.some((a) => slugify(a) === slug))
        return g.self ? 'galaxy:milky-way' : `galaxy:${i}`;
    }
    if (slug === 'milky-way') return 'galaxy:milky-way';
    for (const st of [OBSERVABLE, ...STRUCTURES]) if (slugify(st.name) === slug) return st.id;
    const objs = this.src.objects;
    for (let i = 0; i < objs.length; i++) {
      if (slugify(objs[i].name) === slug || objs[i].aliases.some((a) => slugify(a) === slug))
        return `object:${i}`;
    }
    const star = this.src.stars?.names.find((n) => slugify(n.n) === slug || (n.d && slugify(n.d) === slug));
    if (star) return `star:${star.i}`;
    if (!includeDynamic) return null;
    for (const t of this.dynamic.values()) if (slugify(t.name) === slug) return t.id;
    const craft = SPACECRAFT.find(
      (c) => this.src.spacecraft?.has(c.id) && [c.id, c.name, ...c.aliases].some((n) => slugify(n) === slug),
    );
    if (craft) return craftTargetId(craft.id);
    for (const h of this.src.exoplanets?.hosts ?? []) {
      if ([h.n, ...hostAliases(h.n)].some((n) => slugify(n) === slug)) return exoHostId(h);
      const p = h.p.find((p) => [p.n, ...planetAliases(h, p)].some((n) => slugify(n) === slug));
      if (p) return exoPlanetId(h, p);
    }
    return null;
  }

  /** Index of a named star by display name (case-insensitive). */
  findStar(name: string): number | null {
    const n = name.toLowerCase();
    const s = this.src.stars?.names.find((x) => x.n.toLowerCase() === n);
    return s ? s.i : null;
  }
}

/** "kind:rest" → [kind, rest]. */
export function splitId(id: string): [string, string] {
  const i = id.indexOf(':');
  return i < 0 ? [id, ''] : [id.slice(0, i), id.slice(i + 1)];
}

/** "lat,lon[,alt[,heading[,pitch]]][;Name]" → place. */
export function parsePlaceSpec(spec: string): { place: EarthPlace; name?: string } | null {
  const [coords, name] = spec.split(';');
  const parts = coords.split(',').map(Number);
  if (parts.length < 2 || parts.some((x) => !Number.isFinite(x))) return null;
  const [lat, lon, alt = 1500, heading = 0, pitch = -35] = parts;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { place: { lat, lon, alt, heading, pitch }, name: name ? decodeURIComponent(name) : undefined };
}

export function placeSpec(p: EarthPlace, name?: string): string {
  const f = (x: number, d: number) => Number(x.toFixed(d)).toString();
  const base = `${f(p.lat, 5)},${f(p.lon, 5)},${f(p.alt, 0)},${f(p.heading ?? 0, 0)},${f(p.pitch ?? -35, 0)}`;
  return name ? `${base};${encodeURIComponent(name)}` : base;
}

function starWiki(s: NamedStar): string {
  return s.n.replace(/ /g, '_');
}

/** ENU basis helper for callers that need a place's local frame. */
export function placeBasis(p: EarthPlace) {
  const e = enuToEcefMatrix(p.lat, p.lon).elements;
  return {
    east: new Vector3(e[0], e[1], e[2]),
    north: new Vector3(e[3], e[4], e[5]),
    up: new Vector3(e[6], e[7], e[8]),
  };
}

/** Proper motion, radial velocity and speed relative to the Sun, from the J2000 catalogue entry. */
function motionFacts(cat: StarCatalog, i: number): Record<string, string> {
  const v = cat.velocities;
  if (!v || i === 0) return {};
  const r = new Vector3(cat.positions[i * 3], cat.positions[i * 3 + 1], cat.positions[i * 3 + 2]);
  const vel = new Vector3(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]);
  const d = r.length();
  if (!(d > 0) || vel.lengthSq() === 0) return {};
  const C_KMS = 299_792.458;
  const radial = vel.dot(r) / d; // ly/yr
  const tangential = Math.sqrt(Math.max(0, vel.lengthSq() - radial * radial));
  const pmArcsec = (tangential / d) * (180 / Math.PI) * 3600;
  const hasRv = (cat.flags[i] & 4) !== 0;
  const kms = (x: number) => `${(x * C_KMS).toFixed(Math.abs(x * C_KMS) < 10 ? 1 : 0)} km/s`;
  return {
    'Proper motion':
      pmArcsec >= 0.1 ? `${pmArcsec.toFixed(2)}″/yr` : `${(pmArcsec * 1000).toFixed(1)} mas/yr`,
    ...(hasRv
      ? {
          'Radial velocity': `${radial * C_KMS > 0 ? '+' : ''}${kms(radial)} (${radial > 0 ? 'receding' : 'approaching'})`,
          'Speed vs Sun': kms(vel.length()),
        }
      : { 'Speed vs Sun': `${kms(tangential)} across the sky (radial velocity unknown)` }),
  };
}

const _exoTmp = new Vector3();
const _exoTmp2 = new Vector3();

/** Heliocentric J2000-ecliptic position (m) for RA/Dec (deg) at a distance (m). */
function skyHelio(ra: number, dec: number, meters: number, out: Vector3): Vector3 {
  return raDecToEquatorial(ra, dec, meters, out).applyMatrix3(EQJ_TO_ECL);
}

/** 3 significant figures, plain notation. */
function fmtSig(x: number): string {
  if (x === 0) return '0';
  const d = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(x))));
  return Number(x.toFixed(Math.min(d, 6))).toLocaleString('en-US', { maximumFractionDigits: 6 });
}
