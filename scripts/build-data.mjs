// Starfall data pipeline. `npm run data` (add --force to rebuild everything).
import { fetchTextures } from './fetch-textures.mjs';
import { buildStars } from './build-stars.mjs';
import { buildGalaxies } from './build-galaxies.mjs';
import { writeManifest } from './manifest.mjs';
import { log } from './lib/util.mjs';

const force = process.argv.includes('--force');
const textures = await fetchTextures({ force });
await buildStars();
await buildGalaxies();
await writeManifest({ textures });
log('done');
