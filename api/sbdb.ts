/**
 * /api/sbdb — proxy for the JPL Small-Body Database APIs (asteroids and
 * comets), which do not send CORS headers.
 *
 *   GET /api/sbdb?sstr=NAME|NUMBER|DESIGNATION   exact lookup (object, or a list when ambiguous)
 *   GET /api/sbdb?prefix=TEXT                    name-prefix suggestions (slower, ~4 s)
 *
 * JPL data is public (U.S. Government work), so responses may be cached by
 * the CDN. Self-contained on purpose (no relative imports).
 */

export interface SmallBodyElements {
  epoch: number;
  e: number;
  a: number | null;
  q: number;
  i: number;
  om: number;
  w: number;
  ma: number | null;
  tp: number | null;
  per: number | null;
}

export interface SmallBody {
  pdes: string;
  /** Unambiguous lookup string for ?sstr= (e.g. "1", "1P", "C/1995 O1"). */
  lookup: string;
  fullname: string;
  /** Friendly name: "Ceres", "1P/Halley", "Hale-Bopp (C/1995 O1)". */
  displayName: string;
  /** Best-guess Wikipedia title. */
  wiki: string;
  kind: 'asteroid' | 'comet';
  orbitClass: string | null;
  neo: boolean;
  pha: boolean;
  elements: SmallBodyElements;
  diameterKm: number | null;
  H: number | null;
  albedo: number | null;
  rotationHours: number | null;
}

export type SbdbResponse =
  | { type: 'object'; body: SmallBody }
  | { type: 'list'; list: { name: string; pdes: string }[] }
  | { type: 'none' };

const SBDB = 'https://ssd-api.jpl.nasa.gov/sbdb.api';
const SBDB_QUERY = 'https://ssd-api.jpl.nasa.gov/sbdb_query.api';

const n = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

/** "1 Ceres (A801 AA)" → "Ceres"; "C/1995 O1 (Hale-Bopp)" → "Hale-Bopp (C/1995 O1)". */
export function friendlyNames(
  fullname: string,
  kind: 'asteroid' | 'comet',
): { display: string; wiki: string } {
  const f = fullname.trim().replace(/\s+/g, ' ');
  if (kind === 'asteroid') {
    const numbered = /^(\d+) ([^(]+?)(?: \((.+)\))?$/.exec(f);
    if (numbered) return { display: numbered[2], wiki: `${numbered[1]} ${numbered[2]}` };
    const prov = /^\((.+)\)$/.exec(f) ?? /^(\d+) \((.+)\)$/.exec(f);
    const d = prov ? prov[prov.length - 1] : f;
    return { display: d, wiki: d };
  }
  const named = /^([^(]+?) \((.+)\)$/.exec(f);
  if (named) return { display: `${named[2]} (${named[1]})`, wiki: named[1] };
  return { display: f, wiki: f };
}

interface SbdbRaw {
  code?: string;
  list?: { name: string; pdes: string }[];
  object?: {
    des?: string;
    prefix?: string | null;
    fullname?: string;
    kind?: string;
    neo?: boolean;
    pha?: boolean;
    orbit_class?: { name?: string };
  };
  orbit?: { epoch?: string; elements?: { name: string; value: string }[] };
  phys_par?: { name: string; value: string }[];
}

export function normaliseSbdb(raw: SbdbRaw): SbdbResponse {
  if (raw.list?.length) return { type: 'list', list: raw.list.map((x) => ({ name: x.name, pdes: x.pdes })) };
  const o = raw.object;
  const els = raw.orbit?.elements;
  if (!o?.fullname || !els) return { type: 'none' };
  const el = Object.fromEntries(els.map((x) => [x.name, n(x.value)]));
  const phys = Object.fromEntries((raw.phys_par ?? []).map((x) => [x.name, n(x.value)]));
  const kind = o.kind?.startsWith('c') ? 'comet' : 'asteroid';
  const e = el.e;
  const q = el.q ?? (el.a !== null && e !== null ? el.a * (1 - e) : null);
  const epoch = n(raw.orbit?.epoch);
  if (e === null || q === null || el.i === null || el.om === null || el.w === null || epoch === null)
    return { type: 'none' };
  const names = friendlyNames(o.fullname, kind);
  const des = o.des ?? o.fullname.trim();
  // Non-periodic comets ("C/1995 O1") need their prefix to be unambiguous; "1P" already has it.
  const lookup = kind === 'comet' && o.prefix && !/^\d+[PDI]/.test(des) ? `${o.prefix}/${des}` : des;
  return {
    type: 'object',
    body: {
      pdes: des,
      lookup,
      fullname: o.fullname.trim(),
      displayName: names.display,
      wiki: names.wiki,
      kind,
      orbitClass: o.orbit_class?.name ?? null,
      neo: !!o.neo,
      pha: !!o.pha,
      elements: {
        epoch,
        e,
        a: e < 1 ? (el.a ?? q / (1 - e)) : null,
        q,
        i: el.i,
        om: el.om,
        w: el.w,
        ma: el.ma ?? null,
        tp: el.tp ?? null,
        per: el.per ?? null,
      },
      diameterKm: phys.diameter ?? null,
      H: phys.H ?? null,
      albedo: phys.albedo ?? null,
      rotationHours: phys.rot_per ?? null,
    },
  };
}

function json(body: unknown, status = 200, cache = 'public, max-age=3600, s-maxage=86400'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cache },
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export async function handleSbdb(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const sstr = url.searchParams.get('sstr')?.trim().slice(0, 80);
  const prefix = url.searchParams.get('prefix')?.trim().slice(0, 40);
  try {
    if (sstr) {
      const params = new URLSearchParams({ sstr, 'full-prec': '1', 'phys-par': '1' });
      const res = await fetch(`${SBDB}?${params}`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok && res.status !== 300) return json({ error: `SBDB ${res.status}` }, 502, 'no-store');
      return json(normaliseSbdb((await res.json()) as SbdbRaw));
    }
    if (prefix) {
      if (prefix.length < 3) return json({ type: 'list', list: [] });
      const params = new URLSearchParams({
        fields: 'full_name,pdes',
        'sb-cdata': JSON.stringify({ AND: [`name|RE|^${escapeRe(prefix)}`] }),
        limit: '8',
      });
      const res = await fetch(`${SBDB_QUERY}?${params}`, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return json({ error: `SBDB query ${res.status}` }, 502, 'no-store');
      const j = (await res.json()) as { data?: [string, string][] };
      return json({
        type: 'list',
        list: (j.data ?? []).map(([name, pdes]) => ({ name: name.trim().replace(/\s+/g, ' '), pdes })),
      });
    }
    return json({ error: 'Use ?sstr= or ?prefix=' }, 400, 'no-store');
  } catch (e) {
    return json({ error: `SBDB request failed: ${(e as Error).name}` }, 504, 'no-store');
  }
}

export function GET(request: Request): Promise<Response> {
  return handleSbdb(request);
}
