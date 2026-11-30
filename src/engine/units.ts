/** Physical constants and unit helpers (float64). */
export const SPEED_OF_LIGHT = 299_792_458;
export const METERS_PER_KM = 1_000;
export const METERS_PER_AU = 149_597_870_700;
/** Julian light-year (IAU): 365.25 days × 86 400 s × c. */
export const METERS_PER_LY = 365.25 * 86_400 * SPEED_OF_LIGHT;
/** Parsec (IAU 2015): 648 000 / π au. */
export const METERS_PER_PC = (METERS_PER_AU * 648_000) / Math.PI;
