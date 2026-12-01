/**
 * Procedural cosmic web for the parts of the universe no survey has mapped.
 * ILLUSTRATIVE ONLY: it reproduces the statistics, not real galaxies.
 *
 * Near (≲ 1.6 Gly): a Voronoi-like web. Cluster nodes sit on a jittered grid
 * with a 250 Mly spacing (so voids are ~250 Mly across, as observed), each
 * joined to its nearest neighbours by filaments ~ 10–25 Mly thick, plus a
 * sparse field population. It fades out where the 2MRS survey covers the
 * sky and fills the Zone of Avoidance behind the Milky Way's plane.
 *
 * Far (≳ 1.2 Gly to the dark ages at 44 Gly): on scales of billions of
 * light-years the universe is homogeneous, so galaxies are spread uniformly
 * in volume with only a gentle large-scale modulation, thinning out as we
 * look back to the first galaxies.
 *
 * Output per point: x, y, z (Gly, Sun-centred galactic axes) and w = log10 of
 * the luminosity relative to an L* galaxy, the same layout as the survey data.
 */
import { DARK_AGES_LY } from './structures';

export interface WebOptions {
  seed: number;
  nearCount: number;
  farCount: number;
  /** 2MRS loaded: leave the nearby universe to the real survey. */
  haveNearSurvey: boolean;
}

export interface WebPoints {
  near: Float32Array;
  far: Float32Array;
}

export const NEAR_RADIUS = 1.6; // Gly
export const CELL = 0.25; // Gly
const FAR_INNER = 1.2; // Gly
const DARK_AGES = DARK_AGES_LY / 1e9;
const SIN_ZOA = Math.sin((7 * Math.PI) / 180);

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic hash of integer coordinates → [0, 1). */
function hash4(x: number, y: number, z: number, k: number, seed: number): number {
  let h =
    (seed ^
      Math.imul(x, 0x8da6b343) ^
      Math.imul(y, 0xd8163841) ^
      Math.imul(z, 0xcb1ab31f) ^
      Math.imul(k, 0x165667b1)) >>>
    0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const f = (t: number) => t * t * (3 - 2 * t);
  const fx = f(x - xi);
  const fy = f(y - yi);
  const fz = f(z - zi);
  const h = (a: number, b: number, c: number) => hash4(xi + a, yi + b, zi + c, 7, seed);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(h(0, 0, 0), h(1, 0, 0), fx), lerp(h(0, 1, 0), h(1, 1, 0), fx), fy),
    lerp(lerp(h(0, 0, 1), h(1, 0, 1), fx), lerp(h(0, 1, 1), h(1, 1, 1), fx), fy),
    fz,
  );
}

/** Where the procedural web shows near us (0 = leave it to the survey). */
export function nearWeight(x: number, y: number, z: number, haveSurvey: boolean): number {
  const r = Math.hypot(x, y, z);
  const outer = 1 - smoothstep(NEAR_RADIUS * 0.75, NEAR_RADIUS, r);
  // Very local space belongs to the named galaxies.
  const local = smoothstep(0.08, 0.2, r);
  if (!haveSurvey) return local * outer;
  const beyond = smoothstep(0.35, 1.0, r);
  // 2MRS skips |b| < 5°: fill the Zone of Avoidance.
  const zoa = 1 - smoothstep(SIN_ZOA * 0.7, SIN_ZOA, Math.abs(z) / Math.max(r, 1e-9));
  return Math.max(beyond, zoa * 0.8) * local * outer;
}

interface WebNode {
  x: number;
  y: number;
  z: number;
  m: number;
}

export function generateCosmicWeb(o: WebOptions): WebPoints {
  const rnd = mulberry32(o.seed);
  const gauss = () => {
    let u = 0;
    while (u === 0) u = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
  };

  // ---- nodes on a jittered grid
  const n = Math.ceil((NEAR_RADIUS + CELL) / CELL);
  const nodes = new Map<string, WebNode>();
  const key = (i: number, j: number, k: number) => `${i},${j},${k}`;
  for (let i = -n; i < n; i++)
    for (let j = -n; j < n; j++)
      for (let k = -n; k < n; k++) {
        const x = (i + 0.05 + 0.9 * hash4(i, j, k, 1, o.seed)) * CELL;
        const y = (j + 0.05 + 0.9 * hash4(i, j, k, 2, o.seed)) * CELL;
        const z = (k + 0.05 + 0.9 * hash4(i, j, k, 3, o.seed)) * CELL;
        if (Math.hypot(x, y, z) > NEAR_RADIUS + CELL) continue;
        // Cluster masses: log-normal.
        const u1 = Math.max(hash4(i, j, k, 4, o.seed), 1e-9);
        const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * hash4(i, j, k, 5, o.seed));
        nodes.set(key(i, j, k), { x, y, z, m: Math.exp(0.8 * g) });
      }

  // ---- filaments: each node to its 3 (sometimes 4) nearest neighbours
  const edges: [WebNode, WebNode][] = [];
  const seen = new Set<string>();
  for (const [kk, a] of nodes) {
    const [i, j, k] = kk.split(',').map(Number);
    const cand: { node: WebNode; d: number; key: string }[] = [];
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++) {
          if (!di && !dj && !dk) continue;
          const kb = key(i + di, j + dj, k + dk);
          const b = nodes.get(kb);
          if (b) cand.push({ node: b, d: Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), key: kb });
        }
    cand.sort((p, q) => p.d - q.d);
    const links = 3 + (hash4(i, j, k, 6, o.seed) < 0.35 ? 1 : 0);
    for (const c of cand.slice(0, links)) {
      const e = kk < c.key ? `${kk}|${c.key}` : `${c.key}|${kk}`;
      if (seen.has(e)) continue;
      seen.add(e);
      edges.push([a, c.node]);
    }
  }

  // ---- point budget: filaments 70 %, clusters 20 %, field 10 % (weighted by where the web shows)
  const w = (x: number, y: number, z: number) => nearWeight(x, y, z, o.haveNearSurvey);
  let filMass = 0;
  for (const [a, b] of edges) {
    const len = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    filMass += len * (a.m + b.m) * 0.5 * w((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  }
  let nodeMass = 0;
  for (const a of nodes.values()) nodeMass += Math.pow(a.m, 1.5) * w(a.x, a.y, a.z);
  const out: number[] = [];
  const push = (x: number, y: number, z: number, lum: number) => {
    out.push(x, y, z, lum);
  };
  const lumDraw = (boost: number) => Math.max(-2.5, Math.min(1.4, 0.45 * gauss() - 0.25 + boost));
  const stochastic = (v: number) => Math.floor(v) + (rnd() < v - Math.floor(v) ? 1 : 0);

  const kFil = filMass > 0 ? (o.nearCount * 0.7) / filMass : 0;
  for (const [a, b] of edges) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    const mid = w((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    const cnt = stochastic(len * (a.m + b.m) * 0.5 * mid * kFil);
    if (cnt === 0) continue;
    // A sideways bow so filaments are not ruler-straight.
    let px = -dy;
    let py = dx;
    let pz = 0;
    if (Math.hypot(px, py) < 1e-6 * len) {
      px = 0;
      py = -dz;
      pz = dy;
    }
    const pl = Math.hypot(px, py, pz) || 1;
    const bow = (rnd() - 0.5) * 0.25 * len;
    const sigma = 0.008 + 0.006 * Math.min(2, (a.m + b.m) / 2);
    for (let s = 0; s < cnt; s++) {
      const t = rnd();
      const curve = Math.sin(Math.PI * t) * bow;
      const x = a.x + dx * t + (px / pl) * curve + gauss() * sigma;
      const y = a.y + dy * t + (py / pl) * curve + gauss() * sigma;
      const z = a.z + dz * t + (pz / pl) * curve + gauss() * sigma;
      if (rnd() < w(x, y, z) / Math.max(mid, 1e-3)) push(x, y, z, lumDraw(0));
    }
  }
  const kNode = nodeMass > 0 ? (o.nearCount * 0.2) / nodeMass : 0;
  for (const a of nodes.values()) {
    const cnt = stochastic(Math.pow(a.m, 1.5) * w(a.x, a.y, a.z) * kNode);
    const sigma = 0.01 * Math.pow(a.m, 0.4);
    for (let s = 0; s < cnt; s++)
      push(a.x + gauss() * sigma, a.y + gauss() * sigma, a.z + gauss() * sigma, lumDraw(0.25));
  }
  // Sparse field galaxies (walls and voids are not empty).
  const field = Math.round(o.nearCount * 0.1);
  for (let s = 0, tries = 0; s < field && tries < field * 40; tries++) {
    const x = (rnd() * 2 - 1) * NEAR_RADIUS;
    const y = (rnd() * 2 - 1) * NEAR_RADIUS;
    const z = (rnd() * 2 - 1) * NEAR_RADIUS;
    if (Math.hypot(x, y, z) > NEAR_RADIUS || rnd() > w(x, y, z)) continue;
    push(x, y, z, lumDraw(-0.3));
    s++;
  }
  const near = new Float32Array(out);

  // ---- far: uniform in volume, gently modulated, thinning toward the dark ages
  const far = new Float32Array(o.farCount * 4);
  const r0 = FAR_INNER ** 3;
  const r1 = DARK_AGES ** 3;
  let m = 0;
  for (let tries = 0; m < o.farCount && tries < o.farCount * 20; tries++) {
    const r = Math.cbrt(r0 + rnd() * (r1 - r0));
    const cz = rnd() * 2 - 1;
    const ph = rnd() * 2 * Math.PI;
    const sz = Math.sqrt(1 - cz * cz);
    const x = r * sz * Math.cos(ph);
    const y = r * sz * Math.sin(ph);
    const z = r * cz;
    const inner = smoothstep(FAR_INNER, NEAR_RADIUS, r);
    const firstGalaxies = 1 - smoothstep(DARK_AGES * 0.86, DARK_AGES, r);
    const mottle = 0.62 + 0.38 * valueNoise(x / 1.6, y / 1.6, z / 1.6, o.seed);
    if (rnd() > inner * firstGalaxies * mottle) continue;
    far[m * 4] = x;
    far[m * 4 + 1] = y;
    far[m * 4 + 2] = z;
    far[m * 4 + 3] = 0.25 * gauss();
    m++;
  }
  return { near, far: far.slice(0, m * 4) };
}
