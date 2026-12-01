import { describe, expect, it } from 'vitest';
import {
  comovingDistanceMpc,
  findEllipse,
  mollweideToEquirect,
  packGalaxies,
  parseSkyServerCsv,
  parseTdat,
  raDecToGalactic,
} from './build-cosmos.mjs';

describe('cosmos data helpers', () => {
  it('computes flat ΛCDM comoving distances (H0 70, Ωm 0.3)', () => {
    expect(comovingDistanceMpc(0.1)).toBeCloseTo(418.5, -1);
    expect(comovingDistanceMpc(1)).toBeCloseTo(3303, -1);
    expect(comovingDistanceMpc(0)).toBe(0);
  });

  it('rotates J2000 to galactic axes', () => {
    const gc = raDecToGalactic(266.40499, -28.93617);
    expect(gc[0]).toBeCloseTo(1, 4);
    const ngp = raDecToGalactic(192.85948, 27.12825);
    expect(ngp[2]).toBeCloseTo(1, 4);
  });

  it('parses HEASARC TDAT by its declared column order', () => {
    const tdat = [
      '<HEADER>',
      'table_name = heasarc_twomassrsc',
      'field[name] = char18 // 2MASS name',
      'field[ra] = float8:.4f_degree (key) // Right Ascension',
      'field[dec] = float8:.4f_degree (key) // Declination',
      'field[k_mag] = float4:.3f_mag // K',
      'field[velocity] = int4_km/s // Heliocentric velocity',
      'line[1] = name ra dec k_mag velocity',
      '<DATA>',
      '2MASXJ12304942+1223279|187.7059|12.3911|5.81|1284|',
      '2MASXJ00424433+4116074|10.6847|41.2687|0.80|-300|',
      '<END>',
    ].join('\n');
    const { fields, rows } = parseTdat(tdat);
    expect(fields).toEqual(['name', 'ra', 'dec', 'k_mag', 'velocity']);
    const p = packGalaxies(fields, rows);
    // M87 at cz 1284 km/s ≈ 18 Mpc ≈ 0.06 Gly; Andromeda (blueshifted) dropped.
    expect(p.length).toBe(4);
    const r = Math.hypot(p[0], p[1], p[2]);
    expect(r).toBeGreaterThan(0.05);
    expect(r).toBeLessThan(0.07);
    expect(p[3]).toBeGreaterThan(0); // M87 is brighter than L*
  });

  it('reads redshift columns in km/s or as z, and sexagesimal positions', () => {
    const kms = packGalaxies(['RAJ2000', 'DEJ2000', 'redshift'], [['12 30 49.4', '+12 23 28', '1284']]);
    const z = packGalaxies(['ra', 'dec', 'z'], [['187.7059', '12.3911', String(1284 / 299792.458)]]);
    expect(Math.hypot(kms[0], kms[1], kms[2])).toBeCloseTo(Math.hypot(z[0], z[1], z[2]), 3);
    expect(() => packGalaxies(['a', 'b'], [])).toThrow();
  });

  it('parses SkyServer CSV', () => {
    const { fields, rows } = parseSkyServerCsv('#Table1\nra,dec,z\n150.1,2.2,0.1\n');
    expect(fields).toEqual(['ra', 'dec', 'z']);
    const p = packGalaxies(fields, rows);
    expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo((418.5 * 3.2616) / 1000, 1);
  });

  it('reprojects a Mollweide map to equirectangular', () => {
    // Synthetic 200×100 Mollweide on white: red where l > 0 (left half), blue where b > 0.
    const w = 200;
    const h = 100;
    const px = new Uint8Array(w * h * 3).fill(255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = (x + 0.5 - w / 2) / (w / 2);
        const ny = (h / 2 - (y + 0.5)) / (h / 2);
        if (nx * nx + ny * ny > 1) continue;
        const i = (y * w + x) * 3;
        px[i] = nx < 0 ? 200 : 20; // l > 0 is plotted on the left
        px[i + 1] = 30;
        px[i + 2] = ny > 0 ? 200 : 20;
      }
    }
    const e = findEllipse(px, w, h, 3);
    expect(e.a).toBeCloseTo(100, -1);
    expect(e.b).toBeCloseTo(50, -1);
    const out = mollweideToEquirect(px, w, h, 3, e, 64, 32);
    const at = (i, j) => out.slice((j * 64 + i) * 3, (j * 64 + i) * 3 + 3);
    // l = +90° (column 48), b = +45° (row 8): red and blue
    expect(at(48, 8)[0]).toBeGreaterThan(150);
    expect(at(48, 8)[2]).toBeGreaterThan(150);
    // l = −90° (column 16), b = −45° (row 24): neither
    expect(at(16, 24)[0]).toBeLessThan(60);
    expect(at(16, 24)[2]).toBeLessThan(60);
  });
});
