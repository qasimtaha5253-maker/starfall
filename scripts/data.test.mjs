import { describe, expect, it } from 'vitest';
import { mapHubble, nameKey, parseVizierTsv } from './build-galaxies.mjs';
import { parseMoonElements } from './build-moons.mjs';
import { parseGaiaChunk, photometricAbsMag } from './build-stars.mjs';
import { edgePolyline, figureLines, parseEdge, precessB1875ToJ2000 } from './build-constellations.mjs';
import { Constellation } from 'astronomy-engine';
import { buildSystems, starMatcher } from './build-exoplanets.mjs';
import { parseCsv, parseCsvLine } from './lib/util.mjs';

describe('galaxy catalogue helpers', () => {
  it('normalises catalogue designations', () => {
    expect(nameKey('NGC 0224')).toBe('NGC224');
    expect(nameKey('M 31')).toBe('M31');
    expect(nameKey('ugc 12613')).toBe('UGC12613');
    expect(nameKey('Leo I')).toBe('LEOI');
  });

  it('maps Hubble types to the renderer classes', () => {
    expect(mapHubble('E2')).toBe('E');
    expect(mapHubble('SA(s)b')).toBe('Sb');
    expect(mapHubble('SB(s)c')).toBe('SBc');
    expect(mapHubble('SAB(rs)bc')).toBe('SBbc');
    expect(mapHubble('S0-')).toBe('S0');
    expect(mapHubble('IBm')).toBe('SBm');
    expect(mapHubble('dIrr')).toBe('Irr');
    expect(mapHubble('')).toBeNull();
  });

  it('parses VizieR asu-tsv tables', () => {
    const tsv = [
      '#RESOURCE=yCat_51440004',
      '#Table\tJ_AJ_144_4_table2:',
      '_RAJ2000\t_DEJ2000\tName\tD',
      'deg\tdeg\t\tkpc',
      '--------\t--------\t----\t---',
      '10.68\t41.27\tAndromeda\t783',
      '13.19\t-72.83\tSMC\t64',
      '',
    ].join('\n');
    const [t] = parseVizierTsv(tsv);
    expect(t.name).toBe('J_AJ_144_4_table2');
    expect(t.columns).toEqual(['_RAJ2000', '_DEJ2000', 'Name', 'D']);
    expect(t.rows).toHaveLength(2);
    expect(t.rows[1]).toMatchObject({ Name: 'SMC', D: '64' });
  });

  it('parses quoted and semicolon CSV', () => {
    expect(parseCsvLine('a,"b,c","d ""e"""')).toEqual(['a', 'b,c', 'd "e"']);
    const rows = parseCsv('Name;Type\nNGC0224;G\n', ';');
    expect(rows).toEqual([{ Name: 'NGC0224', Type: 'G' }]);
  });
});

describe('JPL mean elements table', () => {
  const row = (cells) => `<tr>${cells.map((c) => `<td class="text-center">${c}</td>`).join('\n')}</tr>`;
  const html = `<table><tr><th>ID</th></tr>
    ${row(['440', 'Neptune', 'Triton', '801', '<a href="#NEP098">NEP098</a>', '<a href="#EQ">\n equatorial\n</a>', '2000-01-01.5', '354800.', '0.000', '0.0', '63.0', '157.3', '177.7', '5.8792', '675.2', '299.4', '', '', '', '<a href="#refs">53</a>'])}
    ${row(['401', 'Mars', 'Phobos', '401', 'MAR097', 'Laplace', '2000-01-01.5', '9375.', '0.015', '216.3', '189.7', '1.1', '169.2', '0.3187', '1.1', '2.3', '317.7', '52.9', '0.0', '1'])}
  </table>`;

  it('reads elements, frames and missing values', () => {
    const { moons, missing } = parseMoonElements(html);
    expect(moons.triton).toMatchObject({ frame: 'equatorial', a: 354800, i: 157.3, P: 5.8792, poleRa: null });
    expect(moons.phobos).toMatchObject({
      frame: 'laplace',
      a: 9375,
      poleRa: 317.7,
      poleDec: 52.9,
      Pnode: 2.3,
    });
    expect(missing).toContain('Titan');
  });
});

describe('Natural Earth lines', () => {
  it('simplifies, densifies and round-trips through the binary format', async () => {
    const { simplify, encodeLines, densify, chainLines } = await import('./build-earth.mjs');
    const chained = chainLines([
      {
        type: 2,
        points: [
          [0, 0],
          [1, 0],
        ],
      },
      {
        type: 2,
        points: [
          [2, 0],
          [1, 0],
        ],
      },
      {
        type: 1,
        points: [
          [1, 0],
          [1, 1],
        ],
      },
    ]);
    expect(chained).toHaveLength(2);
    expect(chained.find((l) => l.type === 2).points).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    const { decodeEarthLines } = await import('../src/data/earthData.ts');
    const line = [
      [0, 0],
      [0.5, 0.0001],
      [1, 0],
      [1, 1],
    ];
    expect(simplify(line, 0.01)).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
    expect(
      densify(
        [
          [-120, 49],
          [-95, 49],
        ],
        1,
      ),
    ).toHaveLength(26);
    const buf = encodeLines([
      {
        type: 1,
        points: [
          [-120, 49],
          [-95.15, 49.0001],
        ],
      },
      {
        type: 0,
        points: [
          [10.12345, -5.5],
          [10.2, -5.4],
          [10.3, -5.6],
        ],
      },
    ]);
    const dec = decodeEarthLines(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    expect(Array.from(dec.types)).toEqual([1, 0]);
    expect(dec.counts[0]).toBe(26);
    expect(dec.lonLat[0]).toBeCloseTo(-120, 4);
    expect(dec.lonLat[25 * 2]).toBeCloseTo(-95.15, 4);
    expect(dec.lonLat[25 * 2 + 1]).toBeCloseTo(49.0001, 4);
    const last = (dec.lonLat.length / 2 - 1) * 2;
    expect(dec.lonLat[last]).toBeCloseTo(10.3, 4);
    expect(dec.lonLat[last + 1]).toBeCloseTo(-5.6, 4);
  });
});

describe('Gaia DR3 chunk answers', () => {
  const rows = (lo, n, step) =>
    Array.from({ length: n }, (_, k) => `${lo + k * step},${k % 3 ? '' : '12.5'},-3.1,4.2,8.1`).join('\n');
  it('accepts a full answer, NaN for missing values', () => {
    const r = parseGaiaChunk(`hip,rv,pmra,pmdec,gmag\n${rows(1, 8000, 1.25)}\n`, 1, 10_000);
    expect(r).toHaveLength(8000);
    expect(r[1].rv).toBeNaN();
    expect(r[0]).toEqual({ hip: 1, rv: 12.5, pmra: -3.1, pmdec: 4.2, g: 8.1 });
  });
  it('rejects an error page or an answer cut short by the archive’s time limit', () => {
    expect(
      parseGaiaChunk('<VOTABLE><INFO name="QUERY_STATUS" value="ERROR"/></VOTABLE>', 1, 10_000),
    ).toBeNull();
    expect(parseGaiaChunk(`hip,rv,pmra,pmdec,gmag\n${rows(1, 6000, 1.25)}\n`, 1, 10_000)).toBeNull();
  });
  it('accepts the sparse numbers past the main Hipparcos catalogue', () => {
    expect(
      parseGaiaChunk(`hip,rv,pmra,pmdec,gmag\n${rows(120_001, 20, 20)}\n`, 120_001, 120_404),
    ).toHaveLength(20);
  });
});

describe('constellations', () => {
  const EDGES = [
    '559:560 M+ 00:00:00 -82:30:00 00:00:00 -75:00:00 HYI OCT',
    '621:558 M+ 03:30:00 -85:00:00 03:30:00 -82:30:00 MEN OCT',
    '198:199 P+ 08:00:00 +86:30:00 14:30:00 +86:30:00 CAM UMI',
    '317:318 M+ 21:00:00 +86:00:00 21:00:00 +86:10:00 CEP UMI',
    '006:007 P+ 23:35:00 +48:00:00 00:10:00 +48:00:00 AND CAS',
    '283:284 P+ 23:35:00 +66:00:00 00:20:00 +66:00:00 CAS CEP',
    '466:467 P+ 04:40:00 -04:00:00 05:05:00 -04:00:00 ERI ORI',
    '085:086 P+ 18:35:00 +02:00:00 18:52:00 +02:00:00 AQL SER2',
  ];
  const D = Math.PI / 180;
  const unit = (ra, dec) => [
    Math.cos(dec * D) * Math.cos(ra * D),
    Math.cos(dec * D) * Math.sin(ra * D),
    Math.sin(dec * D),
  ];
  const toRaDec = ([x, y, z]) => [(Math.atan2(y, x) / D + 360) % 360, Math.asin(z) / D];

  it('parses Stellarium boundary edges (B1875)', () => {
    const e = parseEdge(EDGES[4]);
    expect(e.type).toBe('P');
    expect(e.ra1).toBeCloseTo(353.75, 6);
    expect(e.ra2).toBeCloseTo(2.5, 6);
    expect(e.dec1).toBe(48);
    expect(e.between).toEqual(['AND', 'CAS']);
    expect(parseEdge('rubbish')).toBeNull();
  });

  it('precessed boundaries separate the two constellations astronomy-engine puts on either side', () => {
    for (const s of EDGES) {
      const e = parseEdge(s);
      const pts = edgePolyline(e);
      expect(pts.length).toBeGreaterThanOrEqual(4);
      if (e.type === 'P') expect(pts.length / 2).toBeGreaterThan(Math.abs(e.ra2 - e.ra1) % 360 > 180 ? 2 : 1);
      const want = e.between.map((x) => x.replace(/\d$/, '')).sort();
      for (let k = 2; k + 1 < pts.length; k += 2) {
        const a = unit(pts[k - 2], pts[k - 1]);
        const b = unit(pts[k], pts[k + 1]);
        const m = a.map((v, j) => v + b[j]);
        // Perpendicular to the edge, on the sky: m × (b − a).
        const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const n = [m[1] * t[2] - m[2] * t[1], m[2] * t[0] - m[0] * t[2], m[0] * t[1] - m[1] * t[0]];
        const ml = Math.hypot(...m);
        const nl = Math.hypot(...n);
        const side = (sgn) =>
          toRaDec(
            m.map((v, j) => v / ml + (sgn * 0.002 * n[j]) / nl).map((v, _j, arr) => v / Math.hypot(...arr)),
          );
        const got = [1, -1]
          .map((sgn) => {
            const [ra, dec] = side(sgn);
            return Constellation(ra / 15, dec).symbol.toUpperCase();
          })
          .sort();
        expect(got, s).toEqual(want);
      }
    }
  });

  it('B1875 → J2000 precession moves points by the expected ~1.75°', () => {
    const [ra, dec] = precessB1875ToJ2000(0, 0);
    expect(ra).toBeGreaterThan(1.5);
    expect(ra).toBeLessThan(1.8);
    expect(dec).toBeGreaterThan(0.6);
    expect(dec).toBeLessThan(0.75);
  });

  it('figure polylines map to catalogue stars and split at stars the catalogue lacks', () => {
    const idx = new Map([
      [10, 0],
      [20, 1],
      [30, 2],
      [50, 3],
    ]);
    expect(figureLines([[10, 20, 30]], idx)).toEqual([[0, 1, 2]]);
    expect(figureLines([[10, 20, 40, 30, 50]], idx)).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(figureLines([[10, 40]], idx)).toEqual([]);
  });

  it('estimates absolute magnitude from the MK luminosity class', () => {
    expect(photometricAbsMag('O9Ia')).toBe(-7);
    expect(photometricAbsMag('A0Iab')).toBe(-6);
    expect(photometricAbsMag('K5Ib')).toBe(-5);
    expect(photometricAbsMag('G8IIIvar')).toBeCloseTo(0.3);
    expect(photometricAbsMag('B2IV-V')).toBeCloseTo(2.2);
    expect(photometricAbsMag('A1Vn')).toBeCloseTo(1.5);
    expect(photometricAbsMag('')).toBeCloseTo(0.3);
  });
});

describe('exoplanet systems', () => {
  const row = (o) => ({
    pl_name: '',
    hostname: '',
    hip_name: '',
    ra: '10',
    dec: '20',
    sy_dist: '5',
    pl_orbper: '',
    pl_orbsmax: '',
    ...o,
  });

  it('groups planets by host, inner first, and drops rows without a position', () => {
    const hosts = buildSystems([
      row({ pl_name: 'Far b', hostname: 'Far', sy_dist: '50', pl_orbsmax: '1' }),
      row({ pl_name: 'Near c', hostname: 'Near', pl_orbsmax: '2', discoverymethod: 'Transit' }),
      row({ pl_name: 'Near b', hostname: 'Near', pl_orbsmax: '0.5', st_teff: '5000' }),
      row({ pl_name: 'Lost b', hostname: 'Lost', sy_dist: '' }),
    ]);
    expect(hosts.map((h) => h.n)).toEqual(['Near', 'Far']);
    expect(hosts[0].p.map((p) => p.n)).toEqual(['Near b', 'Near c']);
    expect(hosts[0].t).toBe(5000);
    expect(hosts[0].p[1].dm).toBe('Transit');
    expect('P' in hosts[0].p[0]).toBe(false); // unknown values are left out
    expect(hosts[0].i).toBe(-1);
  });

  it('matches hosts to catalogue stars by Hipparcos number, else by position and distance', () => {
    const stars = [
      { ra: 0, dec: 0, distLy: 0, isSun: true },
      { ra: 217.3934, dec: -62.6762, distLy: 4.24 },
      { ra: 100, dec: 10, distLy: 100 },
      { ra: 100.001, dec: 10, distLy: 1000 },
    ];
    const match = starMatcher(stars, new Map([[70890, 1]]));
    expect(match({ hip: 'HIP 70890', ra: 0, dec: 0, d: 1 })).toBe(1);
    expect(match({ ra: 217.39347, dec: -62.67618, d: 1.301 })).toBe(1);
    // Same place on the sky, but only one of the two is at the right distance.
    expect(match({ ra: 100.0005, dec: 10, d: 100 / 3.2616 })).toBe(2);
    expect(match({ ra: 100.0005, dec: 10, d: 1000 / 3.2616 })).toBe(3);
    expect(match({ ra: 100.5, dec: 10, d: 100 / 3.2616 })).toBe(-1);
  });
});
