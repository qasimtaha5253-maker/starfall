import { expect, it } from 'vitest';
import type { ExoplanetCatalog } from '../data/exoplanets';
import type { SpacecraftEphemeris } from '../data/spacecraft';
import { Universe } from '../engine/Universe';
import { TargetRegistry } from './targets';

const galaxy = (name: string, aliases: string[] = []) => ({ name, aliases }) as never;
const registry = new TargetRegistry({
  universe: new Universe(),
  stars: null,
  galaxies: [galaxy('Andromeda Galaxy', ['M 31']), galaxy('NGC 147')],
  objects: [],
  exoplanets: {
    hosts: [
      { n: 'TRAPPIST-1', p: [{ n: 'TRAPPIST-1 b' }, { n: 'TRAPPIST-1 e' }] },
      { n: 'eps Eri', p: [{ n: 'eps Eri b' }] },
    ],
  } as unknown as ExoplanetCatalog,
  spacecraft: { has: (id: string) => id !== 'gaia' } as unknown as SpacecraftEphemeris,
});

it.each([
  ['mars', 'body:mars'],
  ['andromeda', 'galaxy:0'],
  ['andromeda-galaxy', 'galaxy:0'],
  ['m-31', 'galaxy:0'],
  ['ngc-147', 'galaxy:1'],
  ['voyager-1', 'craft:voyager-1'],
  ['trappist-1', 'exo:TRAPPIST-1'],
  ['trappist-1-e', 'exo:TRAPPIST-1/e'],
  ['epsilon-eridani', 'exo:eps Eri'],
  ['gaia', null], // its trajectory is not loaded
  ['nonsense', null],
])('finds "%s" from a typed link', (slug, id) => {
  expect(registry.findBySlug(slug)).toBe(id);
});

it('leaves objects with files of their own to the exact id in shared links', () => {
  expect(registry.findBySlug('trappist-1', false)).toBeNull();
});
