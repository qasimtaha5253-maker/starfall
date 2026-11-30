import { describe, expect, it } from 'vitest';
import { mapHubble, nameKey, parseVizierTsv } from './build-galaxies.mjs';
import { parseMoonElements } from './build-moons.mjs';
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
