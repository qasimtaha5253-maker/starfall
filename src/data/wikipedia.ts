import { idbGet, idbSet } from './idbCache';

export interface WikiSummary {
  title: string;
  extract: string;
  thumbnail?: string;
  url?: string;
  /** "standard", "disambiguation", … */
  type?: string;
}

const memory = new Map<string, Promise<WikiSummary | null>>();

/**
 * Short article summary + thumbnail from the Wikipedia REST API
 * (`/api/rest_v1/page/summary/{title}`), cached in memory and IndexedDB.
 */
export function fetchWikiSummary(title: string, lang = 'en'): Promise<WikiSummary | null> {
  const key = `wiki:${lang}:${title}`;
  const hit = memory.get(key);
  if (hit) return hit;
  const p = (async () => {
    const cached = await idbGet<WikiSummary>(key);
    if (cached) return cached;
    try {
      const res = await fetch(
        `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        { headers: { Accept: 'application/json' } },
      );
      if (!res.ok) return null;
      const j = await res.json();
      const summary: WikiSummary = {
        title: j.title,
        extract: j.extract ?? '',
        thumbnail: j.thumbnail?.source,
        url: j.content_urls?.desktop?.page,
        type: j.type,
      };
      void idbSet(key, summary);
      return summary;
    } catch {
      return null;
    }
  })();
  memory.set(key, p);
  return p;
}
