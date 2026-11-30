// Shared helpers for the Starfall data pipeline (Node ≥ 20, no browser APIs).
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CACHE = join(ROOT, 'scripts', '.cache');
export const PUBLIC = join(ROOT, 'public');

const USER_AGENT = 'Starfall-data-pipeline/1.0 (+https://github.com/; build script)';

export async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(p) {
  await mkdir(p, { recursive: true });
}

/** Downloads a URL into the cache (once) and returns the local path. */
export async function download(url, { retries = 3, name } = {}) {
  await ensureDir(CACHE);
  const file = join(
    CACHE,
    name ?? createHash('sha1').update(url).digest('hex').slice(0, 16) + '-' + url.split('/').pop(),
  );
  if (await exists(file)) return file;
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(file, buf);
      return file;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
  }
  throw lastErr;
}

export async function readText(p) {
  return readFile(p, 'utf8');
}

export async function writeOut(relPath, data) {
  const p = join(PUBLIC, relPath);
  await ensureDir(dirname(p));
  await writeFile(p, data);
  return p;
}

export function log(...args) {
  console.log('[data]', ...args);
}
