// Writes public/data/manifest.json listing which assets exist and where the
// data came from, so the app can fall back gracefully (and say so).
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PUBLIC, exists, writeOut, log } from './lib/util.mjs';

async function listDir(rel) {
  const dir = join(PUBLIC, rel);
  if (!(await exists(dir))) return [];
  return (await readdir(dir)).map((f) => `${rel}/${f}`);
}

export async function writeManifest({ sources = {} } = {}) {
  const textures = [
    ...(await listDir('textures/earth')),
    ...(await listDir('textures/moon')),
    ...(await listDir('textures/planets')),
    ...(await listDir('textures/sky')),
  ].map((p) => p.replace(/^textures\//, ''));
  const data = (await listDir('data')).map((p) => p.replace(/^data\//, ''));
  await writeOut(
    'data/manifest.json',
    JSON.stringify({ generated: new Date().toISOString(), textures, data, sources }, null, 2),
  );
  log('manifest', textures.length, 'textures', data.length, 'data files');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await writeManifest();
}
