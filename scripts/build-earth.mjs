// Builds the Earth overlay data from Natural Earth (public domain,
// https://www.naturalearthdata.com, GitHub mirror nvkelso/natural-earth-vector):
//
//   data/earth-lines.bin   coastlines, country borders and state/province lines
//   data/earth-labels.json country, state/province and city label points
//
// earth-lines.bin (little-endian, version 2):
//   char[4] "SFEL", u32 version, u32 lineCount, u32 pointCount,
//   u32 counts[lineCount], u8 types[lineCount] (0 coast, 1 country, 2 state), pad to 4,
//   i32 first[lineCount * 2]       first point of each line, lon/lat in 1e-4°
//   i16 delta[(pointCount − lineCount) * 2]   following points as deltas, 1e-4° (~11 m)
// Long segments are densified to ≤ 1° so chords stay close to the surface.
import { readFile } from 'node:fs/promises';
import { log, tryDownload, warn, writeOut } from './lib/util.mjs';

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson';

export const LINE_SOURCES = [
  { type: 0, file: 'ne_50m_coastline', label: 'Coastlines (Natural Earth 1:50m)', tolerance: 0.01 },
  {
    type: 1,
    file: 'ne_10m_admin_0_boundary_lines_land',
    label: 'Country borders (Natural Earth 1:10m)',
    tolerance: 0.004,
  },
  {
    type: 2,
    file: 'ne_10m_admin_1_states_provinces_lines',
    label: 'State/province borders (Natural Earth 1:10m)',
    tolerance: 0.012,
  },
];

/** Douglas–Peucker simplification of a [lon, lat] polyline (tolerance in degrees). */
export function simplify(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1;
    let bestD = t2;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px;
      const ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** All LineStrings of a GeoJSON FeatureCollection (Multi/LineString and polygon rings). */
export function linesOf(geojson) {
  const out = [];
  for (const f of geojson.features ?? []) {
    const g = f.geometry;
    if (!g) continue;
    if (g.type === 'LineString') out.push(g.coordinates);
    else if (g.type === 'MultiLineString' || g.type === 'Polygon') out.push(...g.coordinates);
    else if (g.type === 'MultiPolygon') for (const p of g.coordinates) out.push(...p);
  }
  return out;
}

async function loadGeojson(file, label) {
  const path = await tryDownload(`${NE}/${file}.geojson`, label, {
    name: `${file}.geojson`,
    timeoutMs: 300_000,
  });
  if (!path) return null;
  return JSON.parse(await readFile(path, 'utf8'));
}

/** Inserts points so no segment is longer than `maxStep` degrees (and deltas fit in int16). */
export function densify(points, maxStep = 1) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1];
    const [bx, by] = points[i];
    const n = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / maxStep);
    for (let k = 1; k < n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
    out.push(points[i]);
  }
  return out;
}

const Q = 1e4; // 1e-4 degree units

export function encodeLines(lines) {
  const qlines = lines.map((l) => ({
    type: l.type,
    points: densify(l.points).map(([lon, lat]) => [Math.round(lon * Q), Math.round(lat * Q)]),
  }));
  const pointCount = qlines.reduce((s, l) => s + l.points.length, 0);
  const n = qlines.length;
  const typesBytes = Math.ceil(n / 4) * 4;
  const deltaBytes = Math.ceil(((pointCount - n) * 4) / 4) * 4;
  const buf = Buffer.alloc(16 + n * 4 + typesBytes + n * 8 + deltaBytes);
  buf.write('SFEL', 0, 'ascii');
  buf.writeUInt32LE(2, 4);
  buf.writeUInt32LE(n, 8);
  buf.writeUInt32LE(pointCount, 12);
  let o = 16;
  for (const l of qlines) {
    buf.writeUInt32LE(l.points.length, o);
    o += 4;
  }
  for (const l of qlines) buf.writeUInt8(l.type, o++);
  o = 16 + n * 4 + typesBytes;
  for (const l of qlines) {
    buf.writeInt32LE(l.points[0][0], o);
    buf.writeInt32LE(l.points[0][1], o + 4);
    o += 8;
  }
  for (const l of qlines)
    for (let i = 1; i < l.points.length; i++) {
      buf.writeInt16LE(l.points[i][0] - l.points[i - 1][0], o);
      buf.writeInt16LE(l.points[i][1] - l.points[i - 1][1], o + 2);
      o += 4;
    }
  return buf;
}

/** Joins lines of the same type whose ends meet (fewer, longer lines → smaller file). */
export function chainLines(lines) {
  const key = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
  const out = [];
  for (const type of new Set(lines.map((l) => l.type))) {
    const pool = lines.filter((l) => l.type === type).map((l) => l.points);
    const byStart = new Map();
    const byEnd = new Map();
    const used = new Uint8Array(pool.length);
    pool.forEach((pts, i) => {
      (byStart.get(key(pts[0])) ?? byStart.set(key(pts[0]), []).get(key(pts[0]))).push(i);
      const e = key(pts[pts.length - 1]);
      (byEnd.get(e) ?? byEnd.set(e, []).get(e)).push(i);
    });
    const take = (list) => list?.find((j) => !used[j]);
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      let pts = pool[i].slice();
      for (;;) {
        const tail = key(pts[pts.length - 1]);
        let j = take(byStart.get(tail));
        if (j !== undefined) {
          used[j] = 1;
          pts = pts.concat(pool[j].slice(1));
          continue;
        }
        j = take(byEnd.get(tail));
        if (j !== undefined) {
          used[j] = 1;
          pts = pts.concat(pool[j].slice(0, -1).reverse());
          continue;
        }
        break;
      }
      out.push({ type, points: pts });
    }
  }
  return out;
}

const round = (x, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export async function buildEarth() {
  // --- lines ---
  const lines = [];
  for (const src of LINE_SOURCES) {
    const gj = await loadGeojson(src.file, src.label);
    if (!gj) continue;
    let before = 0;
    let after = 0;
    for (const raw of linesOf(gj)) {
      before += raw.length;
      const pts = simplify(raw, src.tolerance);
      if (pts.length < 2) continue;
      after += pts.length;
      lines.push({ type: src.type, points: pts });
    }
    log(`earth lines: ${src.file} ${before} → ${after} points`);
  }
  if (lines.length) {
    const chained = chainLines(lines);
    const buf = encodeLines(chained);
    await writeOut('data/earth-lines.bin', buf);
    log(`earth-lines.bin: ${lines.length} → ${chained.length} lines, ${(buf.length / 1e6).toFixed(2)} MB`);
  } else warn('Earth borders: no Natural Earth line data — borders will be missing');

  // --- labels ---
  const labels = { countries: [], states: [], cities: [] };
  const countries = await loadGeojson('ne_50m_admin_0_countries', 'Country labels (Natural Earth)');
  for (const f of countries?.features ?? []) {
    const p = f.properties;
    if (p.LABEL_X === undefined) continue;
    labels.countries.push([
      p.NAME_EN || p.NAME,
      round(p.LABEL_Y),
      round(p.LABEL_X),
      p.MIN_LABEL ?? 3,
      p.MAX_LABEL ?? 8,
    ]);
  }
  const states = await loadGeojson('ne_10m_admin_1_label_points', 'State/province labels (Natural Earth)');
  const seen = new Set();
  for (const f of states?.features ?? []) {
    const p = f.properties;
    if (!p.name || seen.has(p.adm1_code)) continue;
    seen.add(p.adm1_code);
    const [lon, lat] = f.geometry.coordinates;
    labels.states.push([p.name, round(lat), round(lon), p.scalerank ?? 6, p.admin ?? '']);
  }
  const cities = await loadGeojson('ne_10m_populated_places_simple', 'Cities (Natural Earth)');
  for (const f of cities?.features ?? []) {
    const p = f.properties;
    const cap = p.adm0cap ? 2 : /capital/i.test(p.featurecla ?? '') ? 1 : 0;
    labels.cities.push([p.name, round(p.latitude), round(p.longitude), p.min_zoom ?? 6, p.pop_max ?? 0, cap]);
  }
  labels.cities.sort((a, b) => a[3] - b[3] || b[4] - a[4]);
  if (labels.countries.length || labels.cities.length) {
    await writeOut('data/earth-labels.json', JSON.stringify(labels));
    log(
      `earth-labels.json: ${labels.countries.length} countries, ${labels.states.length} states, ${labels.cities.length} cities`,
    );
  } else warn('Earth labels: no Natural Earth label data — place labels will be missing');
  return lines.length > 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await buildEarth();
}
