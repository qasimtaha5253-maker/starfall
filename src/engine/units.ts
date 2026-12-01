/** Physical constants and unit helpers (float64). */
export const SPEED_OF_LIGHT = 299_792_458;
export const METERS_PER_KM = 1_000;
export const METERS_PER_AU = 149_597_870_700;
/** Julian light-year (IAU): 365.25 days × 86 400 s × c. */
export const METERS_PER_LY = 365.25 * 86_400 * SPEED_OF_LIGHT;
/** Parsec (IAU 2015): 648 000 / π au. */
export const METERS_PER_PC = (METERS_PER_AU * 648_000) / Math.PI;
export const METERS_PER_KLY = METERS_PER_LY * 1e3;
export const METERS_PER_MLY = METERS_PER_LY * 1e6;
export const METERS_PER_GLY = METERS_PER_LY * 1e9;
export const LY_PER_PC = METERS_PER_PC / METERS_PER_LY;

export interface Formatted {
  value: string;
  unit: string;
}

/** Formats a number with ~3–4 significant digits and thin grouping for large values. */
export function formatNumber(v: number, sig = 3): string {
  if (!Number.isFinite(v)) return '∞';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1000) return Math.round(v).toLocaleString('en-US');
  if (a >= 100) return v.toFixed(Math.max(0, sig - 3));
  if (a >= 10) return v.toFixed(Math.max(0, sig - 2));
  if (a >= 1) return v.toFixed(Math.max(0, sig - 1));
  return v.toPrecision(sig);
}

/**
 * Distance with an automatically chosen unit:
 * m → km → AU → ly → kly → Mly → Gly.
 */
export function formatDistance(meters: number): Formatted {
  const a = Math.abs(meters);
  if (a < 1_000) return { value: formatNumber(meters, 3), unit: 'm' };
  if (a < 0.1 * METERS_PER_AU) return { value: formatNumber(meters / METERS_PER_KM, 3), unit: 'km' };
  if (a < 0.1 * METERS_PER_LY) return { value: formatNumber(meters / METERS_PER_AU, 3), unit: 'AU' };
  if (a < METERS_PER_KLY) return { value: formatNumber(meters / METERS_PER_LY, 3), unit: 'ly' };
  if (a < METERS_PER_MLY) return { value: formatNumber(meters / METERS_PER_KLY, 3), unit: 'kly' };
  if (a < METERS_PER_GLY) return { value: formatNumber(meters / METERS_PER_MLY, 3), unit: 'Mly' };
  return { value: formatNumber(meters / METERS_PER_GLY, 3), unit: 'Gly' };
}

/** Beyond this, distances are comoving (cosmic expansion matters): the HUD says so. */
export const COMOVING_FROM = METERS_PER_GLY;

/**
 * Speed with an automatically chosen unit:
 * m/s → km/s → c → ly/s → kly/s → Mly/s.
 */
export function formatSpeed(metersPerSecond: number): Formatted {
  const a = Math.abs(metersPerSecond);
  if (a < 1_000) return { value: formatNumber(metersPerSecond, 3), unit: 'm/s' };
  if (a < 0.01 * SPEED_OF_LIGHT) return { value: formatNumber(metersPerSecond / 1_000, 3), unit: 'km/s' };
  if (a < 0.01 * METERS_PER_LY)
    return { value: formatNumber(metersPerSecond / SPEED_OF_LIGHT, 3), unit: 'c' };
  if (a < METERS_PER_KLY) return { value: formatNumber(metersPerSecond / METERS_PER_LY, 3), unit: 'ly/s' };
  if (a < METERS_PER_MLY) return { value: formatNumber(metersPerSecond / METERS_PER_KLY, 3), unit: 'kly/s' };
  if (a < METERS_PER_GLY) return { value: formatNumber(metersPerSecond / METERS_PER_MLY, 3), unit: 'Mly/s' };
  return { value: formatNumber(metersPerSecond / METERS_PER_GLY, 3), unit: 'Gly/s' };
}

export function formatDistanceString(meters: number): string {
  const f = formatDistance(meters);
  return `${f.value} ${f.unit}`;
}

export function formatSpeedString(mps: number): string {
  const f = formatSpeed(mps);
  return `${f.value} ${f.unit}`;
}

/** Parses "450m", "12.5km", "2.1Mly", "3AU"… into metres. Returns NaN if invalid. */
export function parseDistance(text: string): number {
  const m = /^\s*([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*(m|km|au|ly|kly|mly|gly|pc|kpc|mpc)?\s*$/i.exec(text);
  if (!m) return Number.NaN;
  const v = Number.parseFloat(m[1]);
  switch ((m[2] ?? 'm').toLowerCase()) {
    case 'm':
      return v;
    case 'km':
      return v * METERS_PER_KM;
    case 'au':
      return v * METERS_PER_AU;
    case 'ly':
      return v * METERS_PER_LY;
    case 'kly':
      return v * METERS_PER_KLY;
    case 'mly':
      return v * METERS_PER_MLY;
    case 'gly':
      return v * METERS_PER_GLY;
    case 'pc':
      return v * METERS_PER_PC;
    case 'kpc':
      return v * METERS_PER_PC * 1e3;
    case 'mpc':
      return v * METERS_PER_PC * 1e6;
    default:
      return Number.NaN;
  }
}

/** Compact distance token for URLs, e.g. 450m, 12.3km, 1.52AU, 4.2ly, 2.5Mly. */
export function distanceToken(meters: number): string {
  const f = formatDistance(meters);
  const raw =
    f.unit === 'm'
      ? meters
      : f.unit === 'km'
        ? meters / METERS_PER_KM
        : f.unit === 'AU'
          ? meters / METERS_PER_AU
          : f.unit === 'ly'
            ? meters / METERS_PER_LY
            : f.unit === 'kly'
              ? meters / METERS_PER_KLY
              : f.unit === 'Mly'
                ? meters / METERS_PER_MLY
                : meters / METERS_PER_GLY;
  return `${Number(raw.toPrecision(5))}${f.unit}`;
}

/** log10 of a distance in metres, clamped for display on the powers-of-ten bar. */
export function powerOfTen(meters: number): number {
  return Math.log10(Math.max(meters, 1e-3));
}
