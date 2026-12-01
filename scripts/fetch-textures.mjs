// Downloads and post-processes textures into public/textures (run at build time
// on Vercel; outputs are not committed). Missing sources fall back to the app's
// placeholders with a warning. Licences: see public/data/CREDITS.md.
import sharp from 'sharp';
import { join, dirname } from 'node:path';
import { tryDownload, exists, log, PUBLIC, ensureDir } from './lib/util.mjs';

const GH = 'https://raw.githubusercontent.com';
const SSS = 'https://www.solarsystemscope.com/textures/download';
const SVS_MOON = 'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720';
const GAIA_EQUIRECT =
  'https://sci.esa.int/documents/33580/35361/1567215018536-ESA_Gaia_DR2_AllSky_Brightness_Colour_Cartesian_4000x2000.png';

sharp.cache(false);
sharp.concurrency(2);

const jpeg =
  (w, h, q = 86) =>
  (s) =>
    s.resize(w, h, { fit: 'fill' }).jpeg({ quality: q, mozjpeg: true });

/** @type {Array<{out: string, url: string, label: string, process: (s: import('sharp').Sharp) => import('sharp').Sharp}>} */
export const TEXTURES = [
  // Earth — NASA Blue Marble / Black Marble (public domain), via GitHub mirrors
  {
    label: 'Earth day (NASA Blue Marble)',
    out: 'earth/day.jpg',
    url: `${GH}/vasturiano/three-globe/master/example/img/earth-blue-marble.jpg`,
    process: jpeg(4096, 2048, 88),
  },
  {
    label: 'Earth night (NASA Black Marble)',
    out: 'earth/night.jpg',
    url: `${GH}/vasturiano/three-globe/master/example/img/earth-night.jpg`,
    process: jpeg(4096, 2048, 85),
  },
  {
    label: 'Earth ocean mask (NASA)',
    out: 'earth/water.jpg',
    url: `${GH}/turban/webgl-earth/master/images/water_4k.png`,
    process: (s) => s.resize(2048, 1024).greyscale().jpeg({ quality: 85, mozjpeg: true }),
  },
  {
    label: 'Earth clouds (NASA)',
    out: 'earth/clouds.jpg',
    url: `${GH}/turban/webgl-earth/master/images/fair_clouds_4k.png`,
    process: (s) => s.resize(4096, 2048).greyscale().jpeg({ quality: 82, mozjpeg: true }),
  },
  // Moon — NASA SVS CGI Moon Kit, LRO LROC colour mosaic (public domain)
  {
    label: 'Moon (NASA SVS CGI Moon Kit)',
    out: 'moon/moon.jpg',
    url: `${SVS_MOON}/lroc_color_poles_4k.tif`,
    process: jpeg(4096, 2048, 88),
  },
  // Planets — Solar System Scope (CC BY 4.0)
  {
    label: 'Sun (Solar System Scope)',
    out: 'planets/sun.jpg',
    url: `${SSS}/2k_sun.jpg`,
    process: jpeg(2048, 1024),
  },
  {
    label: 'Mercury (Solar System Scope)',
    out: 'planets/mercury.jpg',
    url: `${SSS}/8k_mercury.jpg`,
    process: jpeg(4096, 2048),
  },
  {
    label: 'Venus atmosphere (Solar System Scope)',
    out: 'planets/venus.jpg',
    url: `${SSS}/4k_venus_atmosphere.jpg`,
    process: jpeg(4096, 2048),
  },
  {
    label: 'Mars (Solar System Scope)',
    out: 'planets/mars.jpg',
    url: `${SSS}/8k_mars.jpg`,
    process: jpeg(4096, 2048),
  },
  {
    label: 'Jupiter (Solar System Scope)',
    out: 'planets/jupiter.jpg',
    url: `${SSS}/8k_jupiter.jpg`,
    process: jpeg(4096, 2048),
  },
  {
    label: 'Saturn (Solar System Scope)',
    out: 'planets/saturn.jpg',
    url: `${SSS}/8k_saturn.jpg`,
    process: jpeg(4096, 2048),
  },
  {
    label: 'Saturn rings (Solar System Scope)',
    out: 'planets/saturn-ring.png',
    url: `${SSS}/8k_saturn_ring_alpha.png`,
    process: (s) => s.resize(2048, null).png({ compressionLevel: 9 }),
  },
  {
    label: 'Uranus (Solar System Scope)',
    out: 'planets/uranus.jpg',
    url: `${SSS}/2k_uranus.jpg`,
    process: jpeg(2048, 1024),
  },
  {
    label: 'Neptune (Solar System Scope)',
    out: 'planets/neptune.jpg',
    url: `${SSS}/2k_neptune.jpg`,
    process: jpeg(2048, 1024),
  },
  // Milky Way backdrop — ESA Gaia DR2 all-sky map, equirectangular, galactic coordinates (CC BY-SA 3.0 IGO)
  {
    label: 'Milky Way (ESA Gaia DR2 sky map)',
    out: 'sky/milkyway.jpg',
    url: GAIA_EQUIRECT,
    process: (s) =>
      s
        .flatten({ background: '#000000' })
        .resize(4096, 2048, { fit: 'fill' })
        .jpeg({ quality: 88, mozjpeg: true }),
  },
];

export async function fetchTextures({ force = false } = {}) {
  const available = [];
  for (const t of TEXTURES) {
    const outPath = join(PUBLIC, 'textures', t.out);
    if (!force && (await exists(outPath))) {
      available.push(t.out);
      continue;
    }
    const src = await tryDownload(t.url, t.label, { timeoutMs: 300_000 });
    if (!src) continue;
    try {
      await ensureDir(dirname(outPath));
      await t.process(sharp(src, { limitInputPixels: false })).toFile(outPath);
      log('texture', t.out);
      available.push(t.out);
    } catch (e) {
      console.warn(`[data] WARNING ${t.label}: processing failed (${e.message})`);
    }
  }
  // Half-size variants for phones (GPU memory): "day.jpg" → "day@2k.jpg".
  for (const out of available) {
    const full = join(PUBLIC, 'textures', out);
    const small = full.replace(/(\.[a-z]+)$/, '@2k$1');
    if (!force && (await exists(small))) continue;
    try {
      const meta = await sharp(full).metadata();
      if ((meta.width ?? 0) <= 2048) continue;
      const img = sharp(full).resize(2048, null);
      await (
        out.endsWith('.png') ? img.png({ compressionLevel: 9 }) : img.jpeg({ quality: 86, mozjpeg: true })
      ).toFile(small);
      log('texture', out.replace(/(\.[a-z]+)$/, '@2k$1'));
    } catch (e) {
      console.warn(`[data] WARNING ${out}: 2k variant failed (${e.message})`);
    }
  }
  return available;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await fetchTextures({ force: process.argv.includes('--force') });
}
