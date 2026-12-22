import { kelvinToRgb } from '../../engine/photometry';

/**
 * Star colour modes: the real colour, or a colour scale for one property.
 * The same definitions drive the shader and the on-screen legend.
 */
export const STAR_COLOR_MODES = ['real', 'distance', 'speed', 'temperature', 'magnitude'] as const;
export type StarColorMode = (typeof STAR_COLOR_MODES)[number];

export interface StarColorScale {
  /** Legend title. */
  title: string;
  /** Property values at the two ends of the scale. */
  from: number;
  to: number;
  log: boolean;
  /** Five evenly spaced sRGB stops. */
  stops: readonly [string, string, string, string, string];
  /** Legend tick values, low to high. */
  ticks: readonly number[];
  unit: string;
  note?: string;
}

/** Bright all the way, so faint stars stay visible: gold → rose → violet → cyan. */
const SEQUENTIAL = ['#ffd75e', '#ff8a4c', '#f0569b', '#9a6bff', '#4fd8ff'] as const;

export const STAR_COLOR_SCALES: Record<Exclude<StarColorMode, 'real'>, StarColorScale> = {
  distance: {
    title: 'Distance from the Sun',
    from: 10,
    to: 3000,
    log: true,
    stops: SEQUENTIAL,
    ticks: [10, 50, 200, 800, 3000],
    unit: 'light-years',
  },
  speed: {
    title: 'Speed relative to the Sun',
    from: 5,
    to: 150,
    log: true,
    stops: SEQUENTIAL,
    ticks: [5, 12, 30, 70, 150],
    unit: 'km/s',
    note: 'Grey: not measured',
  },
  temperature: {
    title: 'Surface temperature',
    from: 3000,
    to: 15000,
    log: true,
    stops: ['#ff4a2e', '#ffa53d', '#fff0b8', '#8fc6ff', '#4a7dff'],
    ticks: [3000, 4500, 6700, 10000, 15000],
    unit: 'K',
    note: 'Estimated from each star’s colour',
  },
  magnitude: {
    title: 'Absolute magnitude (true brightness)',
    // Brighter stars have smaller magnitudes.
    from: 12,
    to: -6,
    log: false,
    stops: SEQUENTIAL,
    ticks: [12, 8, 3, -2, -6],
    unit: 'dim → brilliant',
  },
};

/** Position of a value on its scale, 0..1 (mirrored by the shader). */
export function scalePosition(s: StarColorScale, value: number): number {
  const f = s.log ? Math.log : (x: number) => x;
  const t = (f(value) - f(s.from)) / (f(s.to) - f(s.from));
  return Math.min(1, Math.max(0, t));
}

const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** Rises steadily with temperature for blackbody colours. */
const warmth = (r: number, g: number, b: number) => g + b - r;

const TABLE_FROM = 2000;
const TABLE_STEP = 100;
let table: Float32Array | null = null;

/** Surface temperature (K) behind a catalogue colour (linear RGB of a blackbody). */
export function temperatureFromColor(r: number, g: number, b: number): number {
  table ??= Float32Array.from({ length: 200 }, (_, i) => warmth(...kelvinToRgb(TABLE_FROM + i * TABLE_STEP)));
  const w = warmth(toSrgb(r), toSrgb(g), toSrgb(b));
  let lo = 0;
  let hi = table.length - 1;
  if (w <= table[lo]) return TABLE_FROM;
  if (w >= table[hi]) return TABLE_FROM + hi * TABLE_STEP;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid] <= w) lo = mid;
    else hi = mid;
  }
  return TABLE_FROM + (lo + (w - table[lo]) / Math.max(table[hi] - table[lo], 1e-6)) * TABLE_STEP;
}

/** Vertex shader: colour on the current scale; `uScale` = (from, to) in log or plain units. */
export const STAR_COLOR_GLSL = /* glsl */ `
uniform int uColorMode;
uniform vec2 uScale;
uniform bool uScaleLog;
uniform vec3 uStops[5];
vec3 starScaleColor(float value) {
  float v = uScaleLog ? log(max(value, 1e-6)) : value;
  float t = clamp((v - uScale.x) / (uScale.y - uScale.x), 0.0, 1.0) * 4.0;
  vec3 c = mix(uStops[0], uStops[1], clamp(t, 0.0, 1.0));
  c = mix(c, uStops[2], clamp(t - 1.0, 0.0, 1.0));
  c = mix(c, uStops[3], clamp(t - 2.0, 0.0, 1.0));
  return mix(c, uStops[4], clamp(t - 3.0, 0.0, 1.0));
}
`;
