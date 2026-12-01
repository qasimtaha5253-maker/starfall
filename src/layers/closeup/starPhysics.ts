/**
 * Rough stellar parameters for close-up rendering when only catalogue data
 * (spectral type, colour, absolute V magnitude) is known.
 */

const SUN_TEFF = 5772;
const SUN_MBOL = 4.74;
export const SUN_RADIUS_M = 6.957e8;

const CLASS_T: Record<string, [number, number]> = {
  // [temperature at subclass 0, at subclass 9]
  O: [45_000, 31_000],
  B: [30_000, 10_500],
  A: [9_700, 7_400],
  F: [7_200, 6_100],
  G: [5_950, 5_300],
  K: [5_200, 3_900],
  M: [3_850, 2_400],
  L: [2_300, 1_400],
};

/** Effective temperature (K) from a spectral type like "M1-M2Ia-Iab", "A1V", "G2V". */
export function temperatureFromSpectralType(sp: string | undefined): number | null {
  if (!sp) return null;
  const m = /([OBAFGKML])\s*(\d(?:\.\d)?)?/.exec(sp.toUpperCase());
  if (!m) return null;
  const [t0, t9] = CLASS_T[m[1]];
  const sub = m[2] !== undefined ? Math.min(9, Number(m[2])) : 5;
  return t0 + ((t9 - t0) * sub) / 9;
}

/**
 * Effective temperature from a catalogue star colour (linear RGB, as built from
 * B−V with a blackbody fit): the blue/red ratio is monotonic in temperature.
 */
export function temperatureFromColor(r: number, _g: number, b: number): number {
  const ratio = b / Math.max(r, 1e-4);
  const pts: [number, number][] = [
    [0.228, 3_333],
    [0.333, 3_794],
    [0.455, 4_309],
    [0.616, 4_996],
    [0.796, 5_778],
    [1.256, 7_462],
    [1.714, 10_125],
    [2.27, 16_602],
  ];
  if (ratio <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (ratio <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return y0 + ((y1 - y0) * (ratio - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1][1];
}

/** Bolometric correction for the V band (Torres 2010 fit to Flower 1996). */
export function bolometricCorrection(teff: number): number {
  const lt = Math.log10(teff);
  if (lt < 3.7) {
    return (
      -0.190537291496456e5 +
      0.155144866764412e5 * lt -
      0.42127881930171e4 * lt ** 2 +
      0.381476328422343e3 * lt ** 3
    );
  }
  if (lt < 3.9) {
    return (
      -0.370510203809015e5 +
      0.385672629965804e5 * lt -
      0.150651486316025e5 * lt ** 2 +
      0.261724637119416e4 * lt ** 3 -
      0.170623810323864e3 * lt ** 4
    );
  }
  return (
    -0.118115450538963e6 +
    0.137145973583929e6 * lt -
    0.636233812100225e5 * lt ** 2 +
    0.147412923562646e5 * lt ** 3 -
    0.170587278406872e4 * lt ** 4 +
    0.78873172180499e2 * lt ** 5
  );
}

/** Radius (m) from absolute V magnitude and temperature: L = 10^(−0.4 (M_bol − M_bol☉)), R ∝ √L / T². */
export function stellarRadius(absMagV: number, teff: number): number {
  const mbol = absMagV + bolometricCorrection(teff);
  const lum = Math.pow(10, -0.4 * (mbol - SUN_MBOL));
  const r = Math.sqrt(lum) * (SUN_TEFF / teff) ** 2;
  return Math.min(2_000, Math.max(0.005, r)) * SUN_RADIUS_M;
}

/** Blackbody colour (linear RGB, max component 1) for a temperature (Tanner Helland fit). */
export function blackbodyRgb(teff: number): [number, number, number] {
  const t = teff / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const lin = (x: number) => {
    const c = Math.min(Math.max(x, 0), 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const out: [number, number, number] = [lin(r), lin(g), lin(b)];
  const m = Math.max(...out, 1e-6);
  return [out[0] / m, out[1] / m, out[2] / m];
}
