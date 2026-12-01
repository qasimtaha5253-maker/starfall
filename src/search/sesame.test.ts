import { describe, expect, it } from 'vitest';
import { METERS_PER_LY } from '../engine/units';
import {
  assumedDistance,
  categoryOf,
  comovingDistance,
  estimateDistance,
  galaxyDiameterKly,
  mapMorphology,
  parseSesame,
  typeName,
} from './sesame';

const BETELGEUSE = `# Betelgeuse\t#Q49856519
#=S=Simbad (CDS, via url):    1   11ms
%@ 3307519
%I.0 * alf Ori
%C.0 s*r
%J 088.79293899 +07.40706399 = 05:55:10.30 +07:24:25.4
%J.E [8.47 6.36 90] A 2020yCat.1350....0G
%P +26.42 +9.60 [0.25 0.20 0] A 2007A&A...474..653V
%X 6.55 [0.83] A 2007A&A...474..653V
%V v 21.91 ~ [0.51] C 2006AstL...32..759G
%S M1-M2Ia-Iab C 1989ApJS...71..245K
%M.V 0.42 [~] E 2002yCat.2237....0D
%I * 58 Ori
%I HD 39801
%I NAME Betelgeuse
#====Done (2024-Feb-20,10:10:10z)====
`;

const NGC1300 = `# NGC 1300\t#Q1
#=S=Simbad (CDS, via url):    1    6ms
%@ 2251632
%I.0 NGC  1300
%C.0 GiG
%J 049.920812 -19.411111 = 03:19:40.99 -19:24:40.0
%V z 0.005264 [0.000013] A 2004AJ....128.2097S
%T SB(rs)bc C 2003A&A...412...45P
%M.V 10.42 [~] D 2002yCat.2237....0D
`;

const NOTHING = `# Xyzzy\t#Q2
#=S=Simbad (CDS, via url):    0    6ms
#! *** Nothing found ***
`;

describe('Sesame parsing', () => {
  it('reads a star with parallax', () => {
    const r = parseSesame(BETELGEUSE)!;
    expect(r.id).toBe('* alf Ori');
    expect(r.otype).toBe('s*r');
    expect(r.category).toBe('star');
    expect(r.ra).toBeCloseTo(88.792939, 5);
    expect(r.dec).toBeCloseTo(7.407064, 5);
    expect(r.plx).toBe(6.55);
    expect(r.plxErr).toBe(0.83);
    expect(r.vmag).toBe(0.42);
    expect(r.resolver).toBe('SIMBAD');
    expect(r.aliases).toContain('Betelgeuse');
    expect(typeName(r)).toBe('Red supergiant');
    const d = estimateDistance(r)!;
    expect(d.method).toBe('parallax');
    expect(d.meters / METERS_PER_LY).toBeCloseTo(498, -1);
  });

  it('reads a galaxy and estimates its distance from redshift', () => {
    const r = parseSesame(NGC1300)!;
    expect(r.category).toBe('galaxy');
    expect(r.morph).toBe('SB(rs)bc');
    expect(mapMorphology(r.morph)).toBe('SBbc');
    const d = estimateDistance(r)!;
    expect(d.method).toBe('redshift');
    // cz ≈ 1578 km/s → ≈ 22.5 Mpc ≈ 73 Mly
    expect(d.meters / METERS_PER_LY / 1e6).toBeGreaterThan(65);
    expect(d.meters / METERS_PER_LY / 1e6).toBeLessThan(80);
    const diam = galaxyDiameterKly(r.vmag, d.meters);
    expect(diam).toBeGreaterThan(30);
    expect(diam).toBeLessThan(300);
  });

  it('returns null when nothing is found', () => {
    expect(parseSesame(NOTHING)).toBeNull();
  });

  it('classifies object types and falls back to an assumed distance', () => {
    expect(categoryOf('GlC')).toBe('cluster');
    expect(categoryOf('PN')).toBe('nebula');
    expect(categoryOf('QSO')).toBe('quasar');
    expect(categoryOf('SyG')).toBe('galaxy');
    expect(categoryOf('ClG')).toBe('galaxy-group');
    expect(categoryOf('WD*')).toBe('star');
    expect(assumedDistance('nebula')).toBeGreaterThan(assumedDistance('star'));
    const noPlx = { ...parseSesame(BETELGEUSE)!, plx: 0.4, plxErr: 0.5 };
    expect(estimateDistance(noPlx)).toBeNull();
  });

  it('matches the Hubble law at low redshift', () => {
    const d = comovingDistance(0.001) / METERS_PER_LY / 1e6;
    expect(d).toBeCloseTo(((299_792.458 * 0.001) / 70) * 3.2616, 0);
  });
});
