// Writes public/data/manifest.json listing which optional assets exist, so the
// app can fall back gracefully (e.g. procedural planets when textures are missing).
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PUBLIC, exists, writeOut, log } from './lib/util.mjs';

async function listDir(rel) {
  const dir = join(PUBLIC, rel);
  if (!(await exists(dir))) return [];
  return (await readdir(dir)).map((f) => `${rel}/${f}`);
}

export async function writeManifest() {
  const textures = [
    ...(await listDir('textures/earth')),
    ...(await listDir('textures/moon')),
    ...(await listDir('textures/planets')),
    ...(await listDir('textures/galaxies')),
    ...(await listDir('textures/sky')),
  ].map((p) => p.replace(/^textures\//, ''));
  const data = (await listDir('data')).map((p) => p.replace(/^data\//, ''));
  await writeOut(
    'data/manifest.json',
    JSON.stringify({ generated: new Date().toISOString(), textures, data }, null, 2),
  );
  log('manifest', textures.length, 'textures');
}
