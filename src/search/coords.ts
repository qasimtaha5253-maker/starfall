/**
 * Coordinate parsing for the search bar:
 *   Earth: "43.65, -79.38", "43.65N 79.38W", "43°39'N 79°23'W"
 *   Sky:   "05h55m10s +07°24'", "5:55:10.3 +7:24:25", "05 55 10 +07 24 25", "ra 88.79 dec 7.4"
 * Pure functions (no DOM / engine) so they are unit-testable.
 */

export interface LatLon {
  lat: number;
  lon: number;
}

export interface RaDec {
  /** Right ascension, degrees (0..360). */
  ra: number;
  /** Declination, degrees (−90..90). */
  dec: number;
}

const NUM = String.raw`[+-]?\d+(?:[.,]\d+)?`;

/** "43°39'12.5\"N" / "43 39 12.5 N" / "-43.65" → signed degrees, or NaN. */
function parseAngle(s: string): number {
  const t = s.trim().toUpperCase().replace(/,/g, '.');
  const hemi = /[NSEW]$/.exec(t)?.[0] ?? /^[NSEW]/.exec(t)?.[0];
  const body = t.replace(/^[NSEW]\s*|\s*[NSEW]$/g, '');
  const parts = body
    .replace(/[°º′'’″"dDmMsS:]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 3 || parts.some((p) => !/^[+-]?\d+(\.\d+)?$/.test(p))) return NaN;
  const [d, m = '0', sec = '0'] = parts;
  const neg = d.startsWith('-');
  let v = Math.abs(Number(d)) + Number(m) / 60 + Number(sec) / 3600;
  if (Number(m) >= 60 || Number(sec) >= 60) return NaN;
  if (neg || hemi === 'S' || hemi === 'W') v = -v;
  return v;
}

/** Earth latitude/longitude, or null. */
export function parseLatLon(input: string): LatLon | null {
  const q = input.trim();
  if (!q || /[hH]\s*\d|[a-gi-mo-rt-vx-zA-GI-MO-RT-VX-Z]{2,}/.test(q)) return null;
  // Split into two angles: on a comma/semicolon/slash, or between hemisphere-marked halves, or on whitespace.
  let a: string | undefined;
  let b: string | undefined;
  const sep = /\s*[;,/]\s*(?=[\dNSEWnsew+-])/.exec(q);
  if (sep && !/^\d+,\d+$/.test(q.replace(/\s/g, ''))) {
    a = q.slice(0, sep.index);
    b = q.slice(sep.index + sep[0].length);
  } else {
    const hemi = /^(.*?[NSns])\s+(.*[EWew])$/.exec(q) ?? /^([NSns].*?)\s+([EWew].*)$/.exec(q);
    if (hemi) {
      a = hemi[1];
      b = hemi[2];
    } else {
      const two = new RegExp(`^(${NUM})\\s+(${NUM})$`).exec(q);
      if (two) {
        a = two[1];
        b = two[2];
      }
    }
  }
  if (a === undefined || b === undefined) return null;
  // "79.38W, 43.65N" → swap so latitude comes first.
  if (/[EWew]/.test(a) && /[NSns]/.test(b)) [a, b] = [b, a];
  const lat = parseAngle(a);
  const lon = parseAngle(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return null;
  return { lat, lon };
}

/** Right ascension token: "05h55m10s", "5:55:10.3", "05 55 10", or degrees with `deg`. */
function parseRa(s: string, sexagesimalHint: boolean): number {
  const t = s.trim().toLowerCase();
  const hms = /^(\d{1,2})\s*h\s*(?:(\d{1,2}(?:\.\d+)?)\s*m)?\s*(?:(\d{1,2}(?:\.\d+)?)\s*s)?$/.exec(t);
  if (hms) {
    const v = Number(hms[1]) + Number(hms[2] ?? 0) / 60 + Number(hms[3] ?? 0) / 3600;
    return v < 24 ? v * 15 : NaN;
  }
  const parts = t.replace(/[:]/g, ' ').split(/\s+/).filter(Boolean);
  if (parts.length >= 2 || (sexagesimalHint && parts.length === 1 && t.includes(':'))) {
    if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return NaN;
    const [h, m = '0', sec = '0'] = parts;
    const v = Number(h) + Number(m) / 60 + Number(sec) / 3600;
    return v < 24 && Number(m) < 60 && Number(sec) < 60 ? v * 15 : NaN;
  }
  if (/^\d+(\.\d+)?$/.test(t)) {
    const v = Number(t);
    return v >= 0 && v < 360 ? v : NaN;
  }
  return NaN;
}

/** Sky position, or null. Accepts sexagesimal (h/m/s, colons, spaces) or decimal degrees. */
export function parseRaDec(input: string): RaDec | null {
  let q = input
    .trim()
    .replace(/^(ra|α)\s*[:=]?\s*/i, '')
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s+(dec|δ)\s*[:=]?\s*/i, ' ');
  q = q.replace(/[′’]/g, "'").replace(/[″]/g, '"');
  // Split at the declination sign, or at a "h…s"/colon block boundary, or the middle of 6 numbers.
  let raStr: string | undefined;
  let decStr: string | undefined;
  const signed = /^(.*?\S)\s*([+\-−]\s*\d.*)$/.exec(q);
  if (signed && /\d/.test(signed[1])) {
    raStr = signed[1];
    decStr = signed[2].replace('−', '-');
  } else {
    const hBlock = /^(\d{1,2}\s*h[\d\s.ms]*?)\s+(\d.*)$/i.exec(q);
    if (hBlock) {
      raStr = hBlock[1];
      decStr = hBlock[2];
    } else {
      const nums = q.split(/\s+/);
      if (nums.length === 6 || nums.length === 4 || nums.length === 2) {
        raStr = nums.slice(0, nums.length / 2).join(' ');
        decStr = nums.slice(nums.length / 2).join(' ');
      }
    }
  }
  if (!raStr || !decStr) return null;
  const sexagesimal = /h|:|\s/.test(raStr.trim());
  const ra = parseRa(raStr, sexagesimal);
  const dec = parseAngle(decStr.replace(/\s+/g, ' '));
  if (!Number.isFinite(ra) || !Number.isFinite(dec) || Math.abs(dec) > 90) return null;
  return { ra, dec };
}

/** True when the text clearly uses sky notation (hours or RA/Dec keywords). */
export function looksLikeSkyCoordinates(input: string): boolean {
  return /^\s*(ra|α)\b|\d\s*h\s*\d|\bdec\b|δ/i.test(input) || /^\s*\d{1,2}:\d{2}/.test(input);
}

/** "05h55m10.3s" for an RA in degrees. */
export function formatRa(raDeg: number): string {
  const h = (((raDeg % 360) + 360) % 360) / 15;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  const ss = ((h - hh) * 60 - mm) * 60;
  return `${String(hh).padStart(2, '0')}h${String(mm).padStart(2, '0')}m${ss.toFixed(1).padStart(4, '0')}s`;
}

/** "+07°24′25″" for a declination in degrees. */
export function formatDec(decDeg: number): string {
  const sign = decDeg < 0 ? '−' : '+';
  const a = Math.abs(decDeg);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = Math.round(((a - d) * 60 - m) * 60);
  return `${sign}${String(d).padStart(2, '0')}°${String(m).padStart(2, '0')}′${String(s).padStart(2, '0')}″`;
}
