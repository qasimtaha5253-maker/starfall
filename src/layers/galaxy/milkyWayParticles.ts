import {
  ARMS,
  armRadius,
  planePoint,
  BAR_ANGLE,
  BAR_HALF_LENGTH,
  DISC_SCALE_HEIGHT,
  DISC_SCALE_LENGTH,
  GALAXY_RADIUS,
} from './milkyWayModel';

export interface ParticleSet {
  /** Galactocentric ly, 3 per particle. */
  positions: Float32Array;
  /** Linear RGB, 3 per particle (dust: absorption per channel). */
  colors: Float32Array;
  /** Sprite diameter in ly. */
  sizes: Float32Array;
}

export interface MilkyWayParticles {
  stars: ParticleSet;
  dust: ParticleSet;
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Samples star-light and dust particles from the Milky Way density model. */
export function generateMilkyWayParticles(nStars: number, nDust: number, seed = 42): MilkyWayParticles {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const laplace = (h: number) => (r() < 0.5 ? -1 : 1) * -h * Math.log(r() + 1e-12);

  const stars: ParticleSet = {
    positions: new Float32Array(nStars * 3),
    colors: new Float32Array(nStars * 3),
    sizes: new Float32Array(nStars),
  };
  const nBar = Math.round(nStars * 0.2);
  let i = 0;
  // Bar + bulge
  const ca = Math.cos(BAR_ANGLE);
  const sa = Math.sin(BAR_ANGLE);
  while (i < nBar) {
    const bulge = r() < 0.45;
    let x: number;
    let y: number;
    let z: number;
    if (bulge) {
      const R = -2300 * Math.log(r() * r() + 1e-12) * 0.6;
      const th = r() * Math.PI * 2;
      const ph = Math.acos(2 * r() - 1);
      x = R * Math.sin(ph) * Math.cos(th);
      y = R * Math.sin(ph) * Math.sin(th);
      z = (R * Math.cos(ph)) / 1.6;
    } else {
      const u = gauss() * BAR_HALF_LENGTH * 0.45;
      const v = gauss() * 2600;
      z = gauss() * 1000;
      x = -u * ca + v * sa;
      y = u * sa + v * ca;
    }
    const warm = 0.85 + 0.15 * r();
    stars.positions.set([x, y, z], i * 3);
    stars.colors.set([1.0 * warm, 0.78 * warm, 0.52 * warm], i * 3);
    stars.sizes[i] = bulge ? 500 + 700 * r() : 400 + 600 * r();
    i++;
  }
  // Arms: sample directly along the logarithmic spirals (clean, readable structure)
  const nArm = Math.round((nStars - nBar) * 0.62);
  const totalStrength = ARMS.reduce((a, b) => a + b.strength * (b.betaMax - b.betaMin), 0);
  let armCount = 0;
  while (armCount < nArm) {
    let pick = r() * totalStrength;
    let arm = ARMS[0];
    for (const a of ARMS) {
      pick -= a.strength * (a.betaMax - a.betaMin);
      if (pick <= 0) {
        arm = a;
        break;
      }
    }
    const beta = arm.betaMin + r() * (arm.betaMax - arm.betaMin);
    const R0 = armRadius(arm, beta);
    if (R0 > GALAXY_RADIUS * 1.05 || R0 < 4_000) continue;
    // Surface-density weighting so arms fade outward like the disc
    if (r() > Math.exp(-(R0 - 4_000) / (DISC_SCALE_LENGTH * 1.6))) continue;
    const across = gauss() * arm.width * 0.8;
    const R = R0 + across / Math.sin(Math.PI / 2 - arm.pitch);
    const b = beta + (gauss() * 400) / R;
    const [x, y] = planePoint(R, b);
    const z = laplace(DISC_SCALE_HEIGHT * 0.35);
    const hii = r() < 0.05;
    const young = r() < 0.75;
    const c: [number, number, number] = hii
      ? [1.0, 0.4, 0.6]
      : young
        ? [0.62 + 0.15 * r(), 0.74 + 0.12 * r(), 1.0]
        : [1.0, 0.92, 0.8];
    stars.positions.set([x, y, z], i * 3);
    stars.colors.set(c, i * 3);
    stars.sizes[i] = hii ? 200 + 250 * r() : 260 + 420 * r();
    i++;
    armCount++;
  }
  // Smooth old disc (gamma(2) radial proposal) incl. a few large diffuse-glow particles
  while (i < nStars) {
    const R = -DISC_SCALE_LENGTH * Math.log(r() * r() + 1e-12);
    if (R > GALAXY_RADIUS * 1.1 || R < 1500) continue;
    const beta = r() * Math.PI * 2;
    const [x, y] = planePoint(R, beta);
    const glow = r() < 0.12;
    const z = laplace(DISC_SCALE_HEIGHT * (glow ? 0.9 : 0.7));
    stars.positions.set([x, y, z], i * 3);
    stars.colors.set(glow ? [0.09, 0.085, 0.08] : [1.0, 0.9, 0.76], i * 3);
    stars.sizes[i] = glow ? 2_500 + 2_500 * r() : 300 + 500 * r();
    i++;
  }

  // Dust lanes
  const dust: ParticleSet = {
    positions: new Float32Array(nDust * 3),
    colors: new Float32Array(nDust * 3),
    sizes: new Float32Array(nDust),
  };
  let j = 0;
  while (j < nDust) {
    const arm = ARMS[Math.floor(r() * ARMS.length)];
    const beta = arm.betaMin + r() * (arm.betaMax - arm.betaMin);
    const R0 = armRadius(arm, beta);
    if (R0 > GALAXY_RADIUS * 0.95 || R0 < 4_500) continue;
    if (r() > Math.exp(-(R0 - 4_500) / (DISC_SCALE_LENGTH * 1.4))) continue;
    // Dust lanes trace the inner (concave) edge of each arm
    const R = R0 - arm.width * (0.55 + 0.35 * gauss());
    const b = beta + (gauss() * 300) / R;
    const [x, y] = planePoint(R, b);
    const z = laplace(160);
    const k = 0.22 + 0.3 * r();
    dust.positions.set([x, y, z], j * 3);
    // Absorption is stronger in blue (reddening)
    dust.colors.set([0.5 * k, 0.66 * k, 0.88 * k], j * 3);
    dust.sizes[j] = 350 + 650 * r();
    j++;
  }
  return { stars, dust };
}
