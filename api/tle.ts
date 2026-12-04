/**
 * /api/tle — current two-line element sets for the Earth orbiters the app
 * shows (ISS, Hubble), from CelesTrak.
 *
 *   GET /api/tle   →   { fetched: ISO date, tle: [{ norad, name, l1, l2 }] }
 *
 * CelesTrak updates element sets every few hours and asks clients not to
 * download the same data more often than that, so answers are cached by the
 * CDN for two hours and every visitor shares them. Self-contained on purpose
 * (no relative imports).
 */

const CELESTRAK = 'https://celestrak.org/NORAD/elements/gp.php';
/** NORAD catalogue numbers: ISS (ZARYA), HST. */
const CATALOG = [25544, 20580];

export interface TleAnswer {
  fetched: string;
  tle: { norad: number; name: string; l1: string; l2: string }[];
}

/** Parses a CelesTrak FORMAT=TLE answer (name line, then lines 1 and 2). */
export function parseTleText(text: string): { name: string; l1: string; l2: string } | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
  const i = lines.findIndex((l) => l.startsWith('1 '));
  if (i < 0 || !lines[i + 1]?.startsWith('2 ')) return null;
  const l1 = lines[i];
  const l2 = lines[i + 1];
  if (l1.length < 69 || l2.length < 69) return null;
  return { name: i > 0 ? lines[i - 1].trim() : '', l1, l2 };
}

function json(body: unknown, status: number, cache: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  });
}

export async function handleTle(): Promise<Response> {
  const results = await Promise.all(
    CATALOG.map(async (norad) => {
      try {
        const res = await fetch(`${CELESTRAK}?CATNR=${norad}&FORMAT=TLE`, {
          headers: { 'user-agent': 'Starfall/1.0' },
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) return null;
        const t = parseTleText(await res.text());
        return t ? { norad, ...t } : null;
      } catch {
        return null;
      }
    }),
  );
  const tle = results.filter((x): x is NonNullable<typeof x> => x !== null);
  if (!tle.length) return json({ error: 'CelesTrak unavailable' }, 502, 'no-store');
  const answer: TleAnswer = { fetched: new Date().toISOString(), tle };
  return json(answer, 200, 'public, max-age=3600, s-maxage=7200, stale-while-revalidate=86400');
}

export function GET(): Promise<Response> {
  return handleTle();
}
