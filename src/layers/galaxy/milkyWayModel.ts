/**
 * Procedural but accurately sized Milky Way model, shared by the exterior
 * particle rendering and the interior all-sky backdrop (so both views agree).
 *
 * Galactocentric galactic frame (light-years): x from the Sun toward the
 * Galactic Centre, z toward the North Galactic Pole; the Sun sits at
 * (−R₀, 0, +68). Spiral arms are logarithmic spirals with parameters from
 * Reid et al. (2014, ApJ 783, 130), Table 2:
 *   ln(R / R_ref) = −(β − β_ref) · tan ψ,
 * β = Galactocentric azimuth, 0 toward the Sun, increasing in the direction of
 * Galactic rotation (toward +y at the Sun).
 */
const KPC = 3261.56;
/** Reid et al. used R₀ = 8.34 kpc; arm radii are rescaled to this model's R₀ (8.18 kpc). */
const R_SCALE = 26_670 / (8.34 * 3261.56);

export interface SpiralArm {
  name: string;
  /** Reference radius (ly). */
  rRef: number;
  /** Reference azimuth (rad). */
  betaRef: number;
  /** Pitch angle (rad). */
  pitch: number;
  /** Azimuth extent (rad). */
  betaMin: number;
  betaMax: number;
  /** Relative strength (major arms 1). */
  strength: number;
  /** Arm half-width (ly). */
  width: number;
}

const deg = (d: number) => (d * Math.PI) / 180;

export const ARMS: SpiralArm[] = [
  {
    name: 'Scutum–Centaurus',
    rRef: 5.0 * KPC * R_SCALE,
    betaRef: deg(27.6),
    pitch: deg(19.8),
    betaMin: deg(-130),
    betaMax: deg(260),
    strength: 1,
    width: 1300,
  },
  {
    name: 'Sagittarius–Carina',
    rRef: 6.6 * KPC * R_SCALE,
    betaRef: deg(25.6),
    pitch: deg(6.9),
    betaMin: deg(-120),
    betaMax: deg(160),
    strength: 0.75,
    width: 1000,
  },
  {
    name: 'Local (Orion Spur)',
    rRef: 8.4 * KPC * R_SCALE,
    betaRef: deg(8.9),
    pitch: deg(12.8),
    betaMin: deg(-25),
    betaMax: deg(35),
    strength: 0.45,
    width: 800,
  },
  {
    name: 'Perseus',
    rRef: 9.9 * KPC * R_SCALE,
    betaRef: deg(14.2),
    pitch: deg(9.4),
    betaMin: deg(-100),
    betaMax: deg(260),
    strength: 1,
    width: 1300,
  },
  {
    name: 'Outer (Norma–Cygnus)',
    rRef: 13.0 * KPC * R_SCALE,
    betaRef: deg(18.6),
    pitch: deg(13.8),
    betaMin: deg(-60),
    betaMax: deg(220),
    strength: 0.6,
    width: 1200,
  },
];

export const R0_LY = 26_670;
export const DISC_SCALE_LENGTH = 8_500; // ly
export const DISC_SCALE_HEIGHT = 900; // ly (thin + thick blend)
export const DUST_SCALE_HEIGHT = 330; // ly
export const BAR_HALF_LENGTH = 15_000; // ly
export const BAR_ANGLE = deg(27); // between the bar's near end and the Sun–GC line
export const GALAXY_RADIUS = 52_000; // ly (visible disc)

/** Arm radius at azimuth β. */
export function armRadius(arm: SpiralArm, beta: number): number {
  return arm.rRef * Math.exp(-(beta - arm.betaRef) * Math.tan(arm.pitch));
}

/** Galactocentric azimuth β (0 toward the Sun, + toward rotation) of a point. */
export function azimuth(x: number, y: number): number {
  return Math.atan2(y, -x);
}

/** Position (ly, galactocentric) at radius R and azimuth β, in the plane. */
export function planePoint(R: number, beta: number): [number, number] {
  return [-R * Math.cos(beta), R * Math.sin(beta)];
}

/** 0..1 arm proximity at (x, y): max over arms of a Gaussian in distance to the arm. */
export function armDensity(x: number, y: number): number {
  const R = Math.hypot(x, y);
  if (R < 1) return 0;
  const b0 = azimuth(x, y);
  let best = 0;
  for (const arm of ARMS) {
    const t = Math.tan(arm.pitch);
    // Azimuth where this arm passes radius R (+ 2πk windings)
    const betaArm = arm.betaRef - Math.log(R / arm.rRef) / t;
    for (let k = -2; k <= 2; k++) {
      const b = b0 + 2 * Math.PI * k;
      if (b < arm.betaMin || b > arm.betaMax) continue;
      const dBeta = b - betaArm;
      const dist = Math.abs(R * dBeta * Math.sin(arm.pitch));
      const v = arm.strength * Math.exp(-(dist * dist) / (2 * arm.width * arm.width));
      if (v > best) best = v;
    }
  }
  return best;
}

/** Bar (+ bulge) density at (x, y, z), 0..~1. */
export function barDensity(x: number, y: number, z: number): number {
  // Bar axis rotated by BAR_ANGLE from the GC→Sun line (near end at positive l).
  const ca = Math.cos(BAR_ANGLE);
  const sa = Math.sin(BAR_ANGLE);
  const u = -x * ca + y * sa;
  const v = x * sa + y * ca;
  const bar = Math.exp(-((u / BAR_HALF_LENGTH) ** 2) * 2.5 - (v / 3_200) ** 2 - (z / 1_400) ** 2);
  const bulge = Math.exp(-Math.hypot(x, y, z * 1.6) / 2_300);
  return Math.max(bar, bulge * 1.4);
}

/** Stellar emission density (arbitrary units). */
export function starDensity(x: number, y: number, z: number): number {
  const R = Math.hypot(x, y);
  const disc = Math.exp(-R / DISC_SCALE_LENGTH) * Math.exp(-Math.abs(z) / DISC_SCALE_HEIGHT);
  const edge = 1 / (1 + Math.exp((R - GALAXY_RADIUS) / 2500));
  const arms = armDensity(x, y);
  return disc * edge * (0.35 + 1.4 * arms) + 2.2 * barDensity(x, y, z);
}

/** Dust density (absorption), concentrated in the inner edges of arms and the thin disc. */
export function dustDensity(x: number, y: number, z: number): number {
  const R = Math.hypot(x, y);
  if (R < 3_000) return 0;
  const arms = armDensity(x * 1.02, y * 1.02);
  return Math.exp(-R / 12_000) * Math.exp(-Math.abs(z) / DUST_SCALE_HEIGHT) * (0.25 + 1.6 * arms);
}

/** GLSL version of the model for the sky-backdrop ray march (units: ly). */
export const MILKY_WAY_GLSL = /* glsl */ `
const float R0 = ${R0_LY.toFixed(1)};
const float PI = 3.14159265;
const int NARMS = ${ARMS.length};
const float ARM_RREF[NARMS] = float[NARMS](${ARMS.map((a) => a.rRef.toFixed(1)).join(', ')});
const float ARM_BREF[NARMS] = float[NARMS](${ARMS.map((a) => a.betaRef.toFixed(5)).join(', ')});
const float ARM_TAN[NARMS] = float[NARMS](${ARMS.map((a) => Math.tan(a.pitch).toFixed(5)).join(', ')});
const float ARM_SIN[NARMS] = float[NARMS](${ARMS.map((a) => Math.sin(a.pitch).toFixed(5)).join(', ')});
const float ARM_BMIN[NARMS] = float[NARMS](${ARMS.map((a) => a.betaMin.toFixed(4)).join(', ')});
const float ARM_BMAX[NARMS] = float[NARMS](${ARMS.map((a) => a.betaMax.toFixed(4)).join(', ')});
const float ARM_STR[NARMS] = float[NARMS](${ARMS.map((a) => a.strength.toFixed(3)).join(', ')});
const float ARM_W[NARMS] = float[NARMS](${ARMS.map((a) => a.width.toFixed(1)).join(', ')});

float mwArm(vec2 p) {
  float R = length(p);
  if (R < 1.0) return 0.0;
  float b0 = atan(p.y, -p.x);
  float best = 0.0;
  for (int i = 0; i < NARMS; i++) {
    float betaArm = ARM_BREF[i] - log(R / ARM_RREF[i]) / ARM_TAN[i];
    for (int k = -2; k <= 2; k++) {
      float b = b0 + 2.0 * PI * float(k);
      if (b < ARM_BMIN[i] || b > ARM_BMAX[i]) continue;
      float d = abs(R * (b - betaArm) * ARM_SIN[i]);
      best = max(best, ARM_STR[i] * exp(-(d * d) / (2.0 * ARM_W[i] * ARM_W[i])));
    }
  }
  return best;
}

float mwBar(vec3 p) {
  float ca = ${Math.cos(BAR_ANGLE).toFixed(6)};
  float sa = ${Math.sin(BAR_ANGLE).toFixed(6)};
  float u = -p.x * ca + p.y * sa;
  float v = p.x * sa + p.y * ca;
  float bar = exp(-pow(u / ${BAR_HALF_LENGTH.toFixed(1)}, 2.0) * 2.5 - pow(v / 3200.0, 2.0) - pow(p.z / 1400.0, 2.0));
  float bulge = exp(-length(vec3(p.xy, p.z * 1.6)) / 2300.0);
  return max(bar, bulge * 1.4);
}

void mwDensities(vec3 p, out float stars, out float dust, out float arm) {
  float R = length(p.xy);
  arm = mwArm(p.xy);
  float disc = exp(-R / ${DISC_SCALE_LENGTH.toFixed(1)}) * exp(-abs(p.z) / ${DISC_SCALE_HEIGHT.toFixed(1)});
  float edge = 1.0 / (1.0 + exp((R - ${GALAXY_RADIUS.toFixed(1)}) / 2500.0));
  stars = disc * edge * (0.35 + 1.4 * arm) + 2.2 * mwBar(p);
  dust = R < 3000.0 ? 0.0 : exp(-R / 12000.0) * exp(-abs(p.z) / ${DUST_SCALE_HEIGHT.toFixed(1)}) * (0.25 + 1.6 * mwArm(p.xy * 1.02));
}
`;
