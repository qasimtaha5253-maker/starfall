// Shared helpers for the Starfall data pipeline (Node ≥ 20, no browser APIs).
//
// Downloads are cached on disk. On Vercel the cache lives under
// node_modules/.cache (which Vercel persists between builds); locally under
// scripts/.cache. A source that is down never fails the build: callers get
// `null`, a warning is printed, and the app falls back to a placeholder.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CACHE = process.env.STARFALL_DATA_CACHE
  ? process.env.STARFALL_DATA_CACHE
  : process.env.VERCEL
    ? join(ROOT, 'node_modules', '.cache', 'starfall-data')
    : join(ROOT, 'scripts', '.cache');
export const PUBLIC = join(ROOT, 'public');

const USER_AGENT = 'Starfall-data-pipeline/1.0 (+https://github.com/qasimtaha5253-maker/starfall)';

/** Sources that fell back to placeholders this run (reported at the end). */
export const warnings = [];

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

/**
 * Downloads a URL into the cache (once) and returns the local path.
 * Throws on failure; use {@link tryDownload} for optional sources.
 */
export async function download(url, { retries = 2, name, timeoutMs = 120_000, init } = {}) {
  await ensureDir(CACHE);
  const file = join(
    CACHE,
    name ??
      createHash('sha1').update(url).digest('hex').slice(0, 16) + '-' + url.split('/').pop().split('?')[0],
  );
  if (await exists(file)) return file;
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': USER_AGENT, ...(init?.headers ?? {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      await writeFile(file + '.part', buf);
      await rename(file + '.part', file);
      return file;
    } catch (e) {
      lastErr = e;
      if (i < retries) await new Promise((r) => setTimeout(r, 1500 * 2 ** i));
    }
  }
  throw new Error(`${url}: ${lastErr?.message ?? lastErr}`);
}

/** Like {@link download} but returns null (and records a warning) on failure. */
export async function tryDownload(url, label, opts) {
  try {
    return await download(url, opts);
  } catch (e) {
    warn(`${label}: download failed (${e.message})`);
    return null;
  }
}

export function warn(msg) {
  warnings.push(msg);
  console.warn(`[data] WARNING ${msg}`);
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

/** Minimal RFC-4180 CSV line parser (quotes, escaped quotes). */
export function parseCsvLine(line, sep = ',') {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Parses a CSV document into objects keyed by header. */
export function parseCsv(text, sep = ',') {
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  const header = parseCsvLine(lines[0], sep).map((h) => h.trim());
  return lines.slice(1).map((l) => {
    const f = parseCsvLine(l, sep);
    return Object.fromEntries(header.map((h, i) => [h, f[i]?.trim() ?? '']));
  });
}
