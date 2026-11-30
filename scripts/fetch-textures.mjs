// Downloads and post-processes textures into public/textures.
// Every source below is public domain (NASA) or permissively licensed; see
// public/data/CREDITS.md. Optional sources are skipped if unreachable.
import sharp from 'sharp';
import { download, exists, log, PUBLIC, ensureDir } from './lib/util.mjs';
import { join, dirname } from 'node:path';

const GH = 'https://raw.githubusercontent.com';

/** @type {Array<{out: string, url: string, optional?: boolean, process: (s: import('sharp').Sharp) => import('sharp').Sharp}>} */
export const TEXTURES = [
  {
    // NASA Blue Marble Next Generation (public domain), 4096×2048
    out: 'earth/day.jpg',
    url: `${GH}/vasturiano/three-globe/master/example/img/earth-blue-marble.jpg`,
    process: (s) => s.resize(4096, 2048).jpeg({ quality: 88, mozjpeg: true }),
  },
  {
    // NASA Black Marble / Earth at Night (public domain)
    out: 'earth/night.jpg',
    url: `${GH}/vasturiano/three-globe/master/example/img/earth-night.jpg`,
    process: (s) => s.resize(4096, 2048).jpeg({ quality: 85, mozjpeg: true }),
  },
  {
    // Ocean mask derived from NASA Blue Marble (public domain)
    out: 'earth/water.jpg',
    url: `${GH}/turban/webgl-earth/master/images/water_4k.png`,
    process: (s) => s.resize(2048, 1024).greyscale().jpeg({ quality: 85, mozjpeg: true }),
  },
  {
    // NASA Blue Marble cloud layer (public domain)
    out: 'earth/clouds.jpg',
    url: `${GH}/turban/webgl-earth/master/images/fair_clouds_4k.png`,
    process: (s) => s.resize(4096, 2048).greyscale().jpeg({ quality: 82, mozjpeg: true }),
  },
  {
    // Moon colour map from the three.js examples (MIT)
    out: 'moon/moon.jpg',
    url: `${GH}/mrdoob/three.js/dev/examples/textures/planets/moon_1024.jpg`,
    process: (s) => s.jpeg({ quality: 88 }),
  },
  // Solar System Scope textures (CC BY 4.0). Not reachable from every build
  // environment; when missing the app shades these bodies procedurally.
  ...[
    ['sun', '2k_sun.jpg'],
    ['mercury', '2k_mercury.jpg'],
    ['venus', '2k_venus_atmosphere.jpg'],
    ['mars', '2k_mars.jpg'],
    ['jupiter', '2k_jupiter.jpg'],
    ['saturn', '2k_saturn.jpg'],
    ['saturn-ring', '2k_saturn_ring_alpha.png'],
    ['uranus', '2k_uranus.jpg'],
    ['neptune', '2k_neptune.jpg'],
  ].map(([id, file]) => ({
    out: `planets/${id}.${file.endsWith('.png') ? 'png' : 'jpg'}`,
    url: `https://www.solarsystemscope.com/textures/download/${file}`,
    optional: true,
    process: (s) => (file.endsWith('.png') ? s.png() : s.jpeg({ quality: 86 })),
  })),
];

export async function fetchTextures({ force = false } = {}) {
  const available = [];
  for (const t of TEXTURES) {
    const outPath = join(PUBLIC, 'textures', t.out);
    if (!force && (await exists(outPath))) {
      available.push(t.out);
      continue;
    }
    try {
      const src = await download(t.url);
      await ensureDir(dirname(outPath));
      await t.process(sharp(src)).toFile(outPath);
      log('texture', t.out);
      available.push(t.out);
    } catch (e) {
      if (!t.optional) throw e;
      log(`skip optional texture ${t.out}: ${e.message}`);
    }
  }
  return available;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await fetchTextures({ force: process.argv.includes('--force') });
}
