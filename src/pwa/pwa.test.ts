import { describe, expect, it } from 'vitest';
import { DATA_CACHE, FONT_CACHE, pwaOptions, TEXTURE_CACHE } from './config';
import { cacheFor } from './register';

const ORIGIN = 'https://starfall.example';

/** How Workbox applies a pattern: on another origin it must match from the first character. */
function matches(pattern: RegExp, url: string): boolean {
  const m = pattern.exec(url);
  return !!m && (url.startsWith(ORIGIN) || m.index === 0);
}

describe('saved files', () => {
  it('sorts our own textures and catalogues into their caches', () => {
    expect(cacheFor(`${ORIGIN}/textures/earth/day@2k.jpg`, ORIGIN)).toBe(TEXTURE_CACHE);
    expect(cacheFor('/data/stars.bin', ORIGIN)).toBe(DATA_CACHE);
    expect(cacheFor('/data/manifest.json', ORIGIN)).toBe(DATA_CACHE);
    expect(cacheFor('https://fonts.gstatic.com/s/x.woff2', ORIGIN)).toBe(FONT_CACHE);
    expect(cacheFor('/api/places?q=x', ORIGIN)).toBeNull();
    expect(cacheFor('/assets/index.js', ORIGIN)).toBeNull();
  });

  it('never stores anything from Google Maps, or from any other map service', () => {
    const rules = pwaOptions.workbox?.runtimeCaching ?? [];
    expect(rules.length).toBeGreaterThan(3);
    const urls = [
      'https://tile.googleapis.com/v1/3dtiles/root.json?key=x',
      'https://tile.googleapis.com/v1/3dtiles/datasets/a/files/b.glb?session=x',
      'https://tile.googleapis.com/v1/streetview/tiles/3/1/2?session=x',
      'https://tile.googleapis.com/textures/x.jpg',
      'https://tile.googleapis.com/data/x.json',
      'https://maps.googleapis.com/data/x.bin',
      'https://places.googleapis.com/v1/places:autocomplete',
      'https://tiles.openfreemap.org/planet/14/1/2.pbf',
      `${ORIGIN}/api/places?q=toronto`,
      `${ORIGIN}/api/tle`,
    ];
    for (const url of urls) {
      expect(cacheFor(url, ORIGIN)).toBeNull();
      for (const r of rules)
        if (r.urlPattern instanceof RegExp)
          expect(matches(r.urlPattern, url), `${url} ${r.urlPattern}`).toBe(false);
    }
  });
});
