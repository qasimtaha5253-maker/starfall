import { useState } from 'react';
import { useBookmarks, type Bookmark } from '../state/bookmarks';
import { useStore } from '../state/store';
import { navigateToHash } from '../state/deeplinkSync';
import { bookmarkCurrentView } from './InfoPanel';

function BookmarkRow({ b }: { b: Bookmark }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(b.name);
  const { rename, remove } = useBookmarks.getState();
  const go = () => {
    navigateToHash(b.hash);
    if (matchMedia('(max-width: 640px)').matches) useStore.getState().setBookmarksOpen(false);
  };
  return (
    <li className="bm-row">
      {editing ? (
        <form
          className="bm-edit"
          onSubmit={(e) => {
            e.preventDefault();
            rename(b.id, name);
            setEditing(false);
          }}
        >
          <input
            autoFocus
            value={name}
            aria-label="Bookmark name"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              rename(b.id, name);
              setEditing(false);
            }}
          />
        </form>
      ) : (
        <button className="bm-go" onClick={go} title={b.hash}>
          <span className="bm-name">{b.name}</span>
          <span className="bm-meta mono">{new Date(b.created).toLocaleDateString()}</span>
        </button>
      )}
      <button className="icon-button" aria-label={`Rename ${b.name}`} onClick={() => setEditing(true)}>
        ✎
      </button>
      <button className="icon-button" aria-label={`Delete ${b.name}`} onClick={() => remove(b.id)}>
        🗑
      </button>
    </li>
  );
}

/** Bookmarks side drawer (left): saved views with rename and delete. */
export function BookmarksDrawer() {
  const open = useStore((s) => s.bookmarksOpen);
  const items = useBookmarks((s) => s.items);
  if (!open) return null;
  return (
    <aside className="drawer glass" aria-label="Bookmarks">
      <header className="drawer-head">
        <h2>Bookmarks</h2>
        <button
          className="icon-button"
          aria-label="Close bookmarks"
          onClick={() => useStore.getState().setBookmarksOpen(false)}
        >
          ×
        </button>
      </header>
      <button className="button wide" onClick={() => bookmarkCurrentView()}>
        ☆ Save this view
      </button>
      {items.length === 0 ? (
        <p className="drawer-empty">No bookmarks yet. Every view has a link; save the ones you like.</p>
      ) : (
        <ul className="bm-list">
          {items.map((b) => (
            <BookmarkRow key={b.id} b={b} />
          ))}
        </ul>
      )}
    </aside>
  );
}
