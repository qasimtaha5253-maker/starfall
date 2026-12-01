import { useStore } from '../state/store';
import { shareCurrentView } from './InfoPanel';

/** Top-right buttons: bookmarks, share, credits; plus the toast line. */
export function Toolbar() {
  const bookmarksOpen = useStore((s) => s.bookmarksOpen);
  const toast = useStore((s) => s.toast);
  const s = useStore.getState();
  return (
    <>
      <nav className="toolbar" aria-label="Tools">
        <button
          className={`tool glass${bookmarksOpen ? ' active' : ''}`}
          aria-pressed={bookmarksOpen}
          title="Bookmarks"
          onClick={() => s.setBookmarksOpen(!bookmarksOpen)}
        >
          ☆<span className="tool-label">Bookmarks</span>
        </button>
        <button
          className="tool glass"
          title="Copy a link to this view"
          onClick={() => void shareCurrentView()}
        >
          ⤴<span className="tool-label">Share</span>
        </button>
        <button
          className="tool glass"
          title="Data sources and licences"
          onClick={() => s.setCreditsOpen(true)}
        >
          ⓘ<span className="tool-label">Credits</span>
        </button>
      </nav>
      {toast && (
        <div className="toast glass mono" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
