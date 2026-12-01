import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { getEngine } from '../state/engineApi';
import {
  GROUP_LABELS,
  loadRecent,
  SearchController,
  type Provider,
  type RecentSearch,
  type SearchGroup,
  type SearchItem,
  type SearchState,
} from '../search/SearchController';

let controller: SearchController | null = null;
function getController(): SearchController {
  controller ??= new SearchController(getEngine());
  return controller;
}

const PENDING_TEXT: Record<Provider, string> = {
  places: 'Searching places…',
  sbdb: 'Searching JPL small bodies…',
  sesame: 'Asking SIMBAD / NED…',
};

interface Row {
  item: SearchItem | RecentSearch;
  group: SearchGroup | 'recent';
}

/** Groups results (best group first), max 5 per group. */
function arrange(items: SearchItem[]): { group: SearchGroup; items: SearchItem[] }[] {
  const by = new Map<SearchGroup, SearchItem[]>();
  for (const it of items) {
    const g = by.get(it.group) ?? [];
    g.push(it);
    by.set(it.group, g);
  }
  return [...by.entries()]
    .map(([group, list]) => ({ group, items: list.sort((a, b) => a.score - b.score).slice(0, 5) }))
    .sort((a, b) => a.items[0].score - b.items[0].score);
}

/** One search bar for Earth places, the Solar System, stars and deep sky (top centre). */
export function SearchBar() {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SearchState>({ query: '', items: [], pending: [], google: false });
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<RecentSearch[]>([]);
  const root = useRef<HTMLDivElement>(null);
  /** Last touch on the results list (its keyboard-dismissing blur keeps the list open). */
  const listTouch = useRef(0);

  // Close on any tap outside the search (map gestures included), and when a flight starts.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (root.current && e.target instanceof Node && root.current.contains(e.target)) return;
      setOpen(false);
      input.current?.blur();
    };
    document.addEventListener('pointerdown', outside, true);
    const unsub = useStore.subscribe((s, prev) => {
      if (s.flying && s.flying !== prev.flying) {
        setOpen(false);
        input.current?.blur();
      }
    });
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      unsub();
    };
  }, [open]);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const c = getController();
    c.onChange = (s) => setState(s);
    // "/" focuses the search bar (unless typing somewhere else).
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const groups = useMemo(() => arrange(state.items), [state.items]);
  const rows: Row[] = useMemo(() => {
    if (!query.trim()) return recent.map((r) => ({ item: r, group: 'recent' as const }));
    return groups.flatMap((g) => g.items.map((item) => ({ item, group: g.group })));
  }, [groups, query, recent]);

  const run = async (row: Row | undefined) => {
    setError(null);
    let target = row?.item;
    if (!target && query.trim().length >= 2) {
      // Enter with nothing listed: full-text place search (exact addresses).
      setBusy(true);
      try {
        target = (await getController().textSearch(query.trim()))[0];
      } catch {
        /* reported below */
      }
      setBusy(false);
      if (!target) {
        setError('Nothing found.');
        return;
      }
    }
    if (!target) return;
    setBusy(true);
    try {
      await getController().run(target);
      setQuery(target.title);
      setOpen(false);
      input.current?.blur();
    } catch (e) {
      setError((e as Error).message || 'Search failed.');
    } finally {
      setBusy(false);
    }
  };

  const onChange = (v: string) => {
    setQuery(v);
    setActive(0);
    setError(null);
    setOpen(true);
    getController().search(v);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, Math.max(rows.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void run(rows[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      input.current?.blur();
    }
  };

  let rowIndex = -1;
  const renderRow = (row: Row) => {
    rowIndex++;
    const i = rowIndex;
    const it = row.item;
    return (
      <li
        key={`${row.group}:${'key' in it ? it.key : it.title + it.tag}`}
        role="option"
        aria-selected={i === active}
      >
        <button
          className={`search-row${i === active ? ' active' : ''}`}
          onMouseEnter={() => setActive(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void run(row)}
        >
          <span className="search-tag mono">{it.tag}</span>
          <span className="search-text">
            <span className="search-title">{it.title}</span>
            {it.subtitle && <span className="search-sub">{it.subtitle}</span>}
          </span>
        </button>
      </li>
    );
  };

  const showDropdown = open && (rows.length > 0 || state.pending.length > 0 || error || busy);
  return (
    <div className="search" role="search" ref={root}>
      <div className="search-box glass">
        <span className="search-icon" aria-hidden>
          ⌕
        </span>
        <input
          ref={input}
          value={query}
          placeholder="Search Earth, planets, stars, galaxies…"
          aria-label="Search"
          aria-expanded={!!showDropdown}
          aria-controls="search-results"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => {
            setRecent(loadRecent());
            setOpen(true);
          }}
          onBlur={() =>
            setTimeout(() => {
              // Scrolling the list dismisses the keyboard; that is not a reason to close it.
              if (performance.now() - listTouch.current > 600) setOpen(false);
            }, 120)
          }
        />
        {query && (
          <button className="search-clear" aria-label="Clear search" onClick={() => onChange('')}>
            ×
          </button>
        )}
        <kbd className="search-kbd mono" aria-hidden>
          /
        </kbd>
      </div>
      {showDropdown && (
        <div
          className="search-results panel"
          id="search-results"
          onPointerDown={(e) => {
            listTouch.current = performance.now();
            e.stopPropagation();
          }}
          onTouchStart={(e) => {
            listTouch.current = performance.now();
            e.stopPropagation();
            // Hide the keyboard so the whole list is visible and scrolls on its own.
            if (document.activeElement === input.current) input.current?.blur();
          }}
          onTouchMove={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
        >
          {!query.trim() && rows.length > 0 && <div className="search-group">Recent</div>}
          {!query.trim() ? (
            <ul role="listbox">{rows.map(renderRow)}</ul>
          ) : (
            groups.map((g) => (
              <div key={g.group}>
                <div className="search-group">
                  {GROUP_LABELS[g.group]}
                  {g.group === 'earth' && state.google && <span className="search-attrib">Google Maps</span>}
                </div>
                <ul role="listbox">{g.items.map((item) => renderRow({ item, group: g.group }))}</ul>
              </div>
            ))
          )}
          {state.pending.map((p) => (
            <div key={p} className="search-pending mono">
              {PENDING_TEXT[p]}
            </div>
          ))}
          {busy && <div className="search-pending mono">Locating…</div>}
          {error && <div className="search-error">{error}</div>}
          {query.trim() && rows.length === 0 && state.pending.length === 0 && !busy && !error && (
            <div className="search-pending">No matches. Press Enter to search addresses.</div>
          )}
        </div>
      )}
    </div>
  );
}
