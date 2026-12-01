/**
 * Procedural particle model of a galaxy for close-up views, shaped by its
 * Hubble type: spirals (bulge, exponential disc, log-spiral arms, optional
 * bar), lenticulars, ellipticals / spheroidals and irregulars. Coordinates are
 * in units of the galaxy's diameter with the disc in the xy-plane (the same
 * frame as the impostor quad), so the layer scales and orients it.
 */
export interface GalaxyParticles {
  positions: Float32Array;
  colors: Float32Array;
  /** Particle radius in diameter units (for size attenuation). */
  sizes: Float32Array;
  count: number;
}

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r: () => number): number {
  return Math.sqrt(-2 * Math.log(Math.max(r(), 1e-9))) * Math.cos(2 * Math.PI * r());
}

/** Exponential radius with scale length h, truncated at rMax. */
function expRadius(r: () => number, h: number, rMax: number): number {
  for (;;) {
    const x = -h * Math.log(Math.max(r(), 1e-9)) * (1 + r() * 0.5);
    if (x < rMax) return x;
  }
}

const WARM: [number, number, number] = [1.0, 0.82, 0.6];
const WHITE: [number, number, number] = [0.95, 0.93, 0.95];
const BLUE: [number, number, number] = [0.62, 0.75, 1.0];
const PINK: [number, number, number] = [1.0, 0.45, 0.6];

export function generateGalaxyParticles(type: string, count: number, seed = 1): GalaxyParticles {
  const r = rng(seed * 7919 + count);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const elliptical = /^(E|dE|dSph)$/.test(type);
  const lenticular = type === 'S0';
  const irregular = type === 'Irr' || type === 'SBm';
  const barred = type.startsWith('SB') && !irregular;
  const stage = type.replace(/^SB?/, '').charAt(0); // a, b, c, d
  const bulgeFrac = elliptical ? 1 : lenticular ? 0.45 : stage === 'a' ? 0.35 : stage === 'b' ? 0.25 : 0.12;
  const pitch = stage === 'a' ? 0.18 : stage === 'b' ? 0.26 : stage === 'c' ? 0.36 : 0.45; // rad
  const arms = 2;
  const clumps = Array.from({ length: 14 }, () => [gauss(r) * 0.16, gauss(r) * 0.12, 0.03 + r() * 0.06]);

  for (let i = 0; i < count; i++) {
    let x: number;
    let y: number;
    let z: number;
    let c: readonly number[];
    let size = 0.0025;
    const u = r();
    if (elliptical) {
      const rad = expRadius(r, 0.09, 0.5);
      const th = Math.acos(2 * r() - 1);
      const ph = 2 * Math.PI * r();
      x = rad * Math.sin(th) * Math.cos(ph);
      y = rad * Math.sin(th) * Math.sin(ph) * 0.8;
      z = rad * Math.cos(th) * 0.65;
      c = WARM;
      size = 0.003;
    } else if (irregular) {
      const k = clumps[Math.floor(r() * clumps.length)];
      x = k[0] + gauss(r) * k[2];
      y = k[1] + gauss(r) * k[2];
      z = gauss(r) * 0.03;
      c = r() < 0.2 ? PINK : r() < 0.6 ? BLUE : WHITE;
    } else if (u < bulgeFrac) {
      // Bulge (and bar)
      const rad = expRadius(r, 0.035, 0.25);
      const th = Math.acos(2 * r() - 1);
      const ph = 2 * Math.PI * r();
      x = rad * Math.sin(th) * Math.cos(ph);
      y = rad * Math.sin(th) * Math.sin(ph);
      z = rad * Math.cos(th) * 0.7;
      if (barred && r() < 0.55) {
        x = (r() - 0.5) * 0.32;
        y = gauss(r) * 0.025;
        z = gauss(r) * 0.02;
      }
      c = WARM;
      size = 0.003;
    } else {
      // Disc, with spiral arms (none for lenticulars)
      const rad = expRadius(r, 0.13, 0.5);
      let ang = 2 * Math.PI * r();
      if (!lenticular && r() < 0.72) {
        const arm = Math.floor(r() * arms);
        const r0 = barred ? 0.16 : 0.05;
        const base = Math.log(Math.max(rad, r0) / r0) / Math.tan(pitch);
        ang = base + (arm * 2 * Math.PI) / arms + gauss(r) * (0.18 + 0.25 * (1 - rad * 2));
        const young = r();
        c = young < 0.12 ? PINK : young < 0.65 ? BLUE : WHITE;
        size = young < 0.12 ? 0.004 : 0.0028;
      } else {
        c = rad < 0.15 ? WARM : WHITE;
      }
      x = rad * Math.cos(ang);
      y = rad * Math.sin(ang);
      z = gauss(r) * (0.006 + 0.012 * rad);
    }
    positions.set([x, y, z], i * 3);
    const v = 0.75 + r() * 0.5;
    colors.set([c[0] * v, c[1] * v, c[2] * v], i * 3);
    sizes[i] = size * (0.7 + r() * 0.6);
  }
  return { positions, colors, sizes, count };
}
