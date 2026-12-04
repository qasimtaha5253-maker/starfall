// Starfall data pipeline: `npm run data` (add --force to re-process textures).
// Runs during the Vercel build (see vercel.json) and locally. Downloads are
// cached (node_modules/.cache/starfall-data on Vercel, scripts/.cache locally).
// A source that is down never fails the build: the app falls back to its
// placeholder for that dataset and a warning is printed here and in the browser.
import { fetchTextures } from './fetch-textures.mjs';
import { buildStars } from './build-stars.mjs';
import { buildGalaxies } from './build-galaxies.mjs';
import { buildAsteroids } from './build-asteroids.mjs';
import { buildMoons } from './build-moons.mjs';
import { buildEarth } from './build-earth.mjs';
import { buildCosmos } from './build-cosmos.mjs';
import { buildSpacecraft } from './build-spacecraft.mjs';
import { writeManifest } from './manifest.mjs';
import { CACHE, log, warn, warnings } from './lib/util.mjs';

const force = process.argv.includes('--force');
const sources = {};

async function step(name, fn) {
  const t0 = Date.now();
  try {
    sources[name] = (await fn()) ?? true;
  } catch (e) {
    warn(`${name}: ${e.message}`);
    sources[name] = false;
  }
  log(`${name} done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

log(`cache: ${CACHE}`);
await step('textures', () => fetchTextures({ force }));
await step('stars', buildStars);
await step('galaxies', buildGalaxies);
await step('asteroids', buildAsteroids);
await step('moons', buildMoons);
await step('earth', buildEarth);
await step('cosmos', buildCosmos);
await step('spacecraft', buildSpacecraft);
await writeManifest({ sources });

if (warnings.length) {
  console.warn(`\n[data] ${warnings.length} source(s) unavailable — fallbacks or placeholders used:`);
  for (const w of warnings) console.warn(`  • ${w}`);
} else {
  log('all real data sources downloaded');
}
