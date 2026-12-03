import { describe, expect, it } from 'vitest';
import { mapHubble, nameKey, parseVizierTsv } from './build-galaxies.mjs';
import { parseMoonElements } from './build-moons.mjs';
import { parseGaiaChunk } from './build-stars.mjs';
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
