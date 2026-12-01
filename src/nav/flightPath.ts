/**
 * Smooth and efficient zooming and panning (van Wijk & Nuij, 2003).
 *
 * A view is a centre point c and a width w (here: the camera's distance to
 * what it looks at). The optimal path between (c0, w0) and (c1, w1) moves the
 * centre along the straight line while the width first grows ("rise out")
 * then shrinks ("descend"). S is the path length in the paper's metric, which
 * grows with log(distance), so durations ∝ S scale logarithmically.
 *
 * This implementation also returns the *remaining* pan distance computed in a
 * numerically stable closed form, so the end of a 10²²-metre flight can be
 * expressed relative to the destination without float64 cancellation.
 */
export interface VanWijkPath {
  /** Total path length (dimensionless). */
  S: number;
  /** Pan distance travelled at parameter s ∈ [0, S]. */
  u(s: number): number;
  /** Remaining pan distance u1 − u(s), stable near s = S. */
  remaining(s: number): number;
  /** View width at s. */
  w(s: number): number;
  u1: number;
  w0: number;
  w1: number;
}

/** Curvature parameter ρ; √2 is the paper's recommended value. */
export const DEFAULT_RHO = 1.42;

export function vanWijkPath(u1: number, w0: number, w1: number, rho = DEFAULT_RHO): VanWijkPath {
  const r2 = rho * rho;
  const r4 = r2 * r2;
  // Pure zoom when the pan is negligible against the zoom: the general form
  // cancels huge cosh/sinh terms and loses all precision at cosmic ratios
  // (e.g. Earth → the whole observable universe).
  if (u1 < 1e-6 * Math.max(w0, w1)) {
    const k = w1 < w0 ? -1 : 1;
    const S = Math.abs(Math.log(w1 / w0)) / rho;
    return {
      S,
      u: (s) => (S > 0 ? (u1 * s) / S : u1),
      remaining: (s) => (S > 0 ? u1 * (1 - s / S) : 0),
      w: (s) => w0 * Math.exp(k * rho * s),
      u1,
      w0,
      w1,
    };
  }
  const b0 = (w1 * w1 - w0 * w0 + r4 * u1 * u1) / (2 * w0 * r2 * u1);
  const b1 = (w1 * w1 - w0 * w0 - r4 * u1 * u1) / (2 * w1 * r2 * u1);
  // r = ln(−b + √(b²+1)) = −asinh(b), computed stably for large |b|.
  const r0 = -Math.asinh(b0);
  const r1 = -Math.asinh(b1);
  const S = (r1 - r0) / rho;
  const coshR0 = Math.cosh(r0);
  const sinhR0 = Math.sinh(r0);
  const k = w0 / r2;
  return {
    S,
    u: (s) => k * (coshR0 * Math.tanh(rho * s + r0) - sinhR0),
    // u1 − u(s) = k·cosh(r0)·[tanh(ρS + r0) − tanh(ρs + r0)]
    //           = k·cosh(r0)·sinh(ρ(S − s)) / (cosh(ρS + r0)·cosh(ρs + r0))
    remaining: (s) =>
      (k * coshR0 * Math.sinh(rho * (S - s))) / (Math.cosh(rho * S + r0) * Math.cosh(rho * s + r0)),
    w: (s) => (w0 * coshR0) / Math.cosh(rho * s + r0),
    u1,
    w0,
    w1,
  };
}

/** Smooth ease-in-out (quintic smootherstep) for the path parameter. */
export function smootherstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Flight duration (s) for a path: logarithmic in the scale range, clamped.
 * Reduced motion gives shorter, simpler flights.
 */
export function flightDuration(S: number, reducedMotion = false): number {
  if (reducedMotion) return Math.min(2.0, 0.8 + 0.08 * S);
  return Math.min(14, Math.max(2.2, 1.4 + 0.42 * S));
}
