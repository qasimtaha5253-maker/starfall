import { create } from 'zustand';

/** A saved view: a deep-link hash plus a name. Stored in localStorage (no login). */
export interface Bookmark {
  id: string;
  name: string;
  hash: string;
  created: number;
}

const KEY = 'starfall.bookmarks';

function load(): Bookmark[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v)
      ? v.filter((b) => b && typeof b.hash === 'string' && typeof b.name === 'string')
      : [];
  } catch {
    return [];
  }
}

function persist(items: Bookmark[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    /* private mode / quota */
  }
}

interface BookmarkState {
  items: Bookmark[];
  add: (name: string, hash: string) => Bookmark;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
}

export const useBookmarks = create<BookmarkState>()((set, get) => ({
  items: load(),
  add: (name, hash) => {
    const b: Bookmark = {
      id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: name.trim() || 'Saved view',
      hash,
      created: Date.now(),
    };
    const items = [b, ...get().items];
    persist(items);
    set({ items });
    return b;
  },
  rename: (id, name) => {
    const items = get().items.map((b) => (b.id === id ? { ...b, name: name.trim() || b.name } : b));
    persist(items);
    set({ items });
  },
  remove: (id) => {
    const items = get().items.filter((b) => b.id !== id);
    persist(items);
    set({ items });
  },
}));
