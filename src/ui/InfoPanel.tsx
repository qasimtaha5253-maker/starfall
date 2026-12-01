import { useEffect, useMemo, useState } from 'react';
import { Vector3 } from 'three';
import { getEngine } from '../state/engineApi';
import { useStore } from '../state/store';
import { useBookmarks } from '../state/bookmarks';
import { fetchWikiSummary, type WikiSummary } from '../data/wikipedia';
import { encodeView } from '../state/deeplink';
import { formatDistanceString } from '../engine/units';
import type { Target } from '../nav/targets';

const _v = new Vector3();

/** Copies the current view's link (the URL hash is kept in sync with the view). */
export async function shareCurrentView(): Promise<void> {
  const url = `${location.origin}${location.pathname}${encodeView(getEngine().currentView())}`;
  const { showToast } = useStore.getState();
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: 'Starfall', url });
      return;
    }
    await navigator.clipboard.writeText(url);
    showToast('Link copied');
  } catch {
    showToast(url);
  }
}

/** Saves the current view as a bookmark, named after the selection if any. */
export function bookmarkCurrentView(name?: string): void {
  const e = getEngine();
  const sel = useStore.getState().selection;
  const t = sel ? e.targets.resolve(sel) : null;
  const tel = useStore.getState().telemetry;
  const fallback =
    tel.lat !== null && tel.lon !== null
      ? `${tel.lat.toFixed(3)}°, ${tel.lon.toFixed(3)}° · ${formatDistanceString(tel.altitude)}`
      : `${tel.nearestBody} · ${formatDistanceString(tel.altitude)}`;
  useBookmarks.getState().add(name ?? t?.name ?? fallback, encodeView(e.currentView()));
  useStore.getState().showToast('Bookmark saved');
}

function useLiveDistances(target: Target | null) {
  const [d, setD] = useState<{ camera: number; earth: number } | null>(null);
  useEffect(() => {
    if (!target) return;
    const update = () => {
      const e = getEngine();
      e.camera.updateDerived(e.universe);
      const p = target.position(_v);
      setD({ camera: p.distanceTo(e.camera.helio), earth: target.distanceFromEarth() });
    };
    update();
    const id = setInterval(update, 500);
    return () => clearInterval(id);
  }, [target]);
  return d;
}

/** Glass info panel for the selected object (slides in from the right). */
export function InfoPanel() {
  const selection = useStore((s) => s.selection);
  const target = useMemo(() => (selection ? getEngine().targets.resolve(selection) : null), [selection]);
  const dist = useLiveDistances(target);
  const [loaded, setLoaded] = useState<{ title: string; summary: WikiSummary } | null>(null);
  const wiki = loaded && target?.wiki === loaded.title ? loaded.summary : null;
  // Phones: the sheet starts compact so the object centred on screen stays visible.
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = expandedFor !== null && expandedFor === selection;

  useEffect(() => {
    const title = target?.wiki;
    if (!title) return;
    let live = true;
    void fetchWikiSummary(title).then((w) => {
      if (live && w && w.extract && w.type !== 'disambiguation') setLoaded({ title, summary: w });
    });
    return () => {
      live = false;
    };
  }, [target]);

  if (!target) return null;
  const isPlace = target.kind === 'place';
  const close = () => getEngine().select(null);

  return (
    <aside
      className={`info-panel glass${expanded ? '' : ' compact'}`}
      aria-label={`${target.name} information`}
    >
      <header className="info-head">
        <div>
          <div className="info-type mono">{target.type}</div>
          <h2 className="info-name">{target.name}</h2>
        </div>
        <div className="info-head-buttons">
          <button
            className="button info-more"
            aria-expanded={expanded}
            onClick={() => setExpandedFor(expanded ? null : selection)}
          >
            {expanded ? 'Less' : 'More'}
          </button>
          <button className="icon-button" aria-label="Close" onClick={close}>
            ×
          </button>
        </div>
      </header>
      <div className="info-body">
        {dist && (
          <dl className="info-stats mono">
            <div>
              <dt>From camera</dt>
              <dd>{formatDistanceString(dist.camera)}</dd>
            </div>
            {!isPlace && target.id !== 'body:earth' && (
              <div>
                <dt>From Earth</dt>
                <dd>{target.distanceKnown === false ? 'unknown' : formatDistanceString(dist.earth)}</dd>
              </div>
            )}
            {target.diameter !== undefined && (
              <div>
                <dt>Size</dt>
                <dd>{formatDistanceString(target.diameter)} across</dd>
              </div>
            )}
          </dl>
        )}
        {target.note && <p className="info-note">{target.note}</p>}
        {wiki?.thumbnail && <img className="info-thumb" src={wiki.thumbnail} alt="" loading="lazy" />}
        {wiki && (
          <p className="info-extract">
            {wiki.extract}{' '}
            {wiki.url && (
              <a href={wiki.url} target="_blank" rel="noreferrer">
                Wikipedia
              </a>
            )}
          </p>
        )}
        {Object.keys(target.facts).length > 0 && (
          <dl className="info-facts">
            {Object.entries(target.facts).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <footer className="info-actions">
        <button className="button" onClick={() => getEngine().flyTo(target)}>
          Fly to
        </button>
        <button className="button" onClick={() => bookmarkCurrentView(target.name)}>
          ☆ Bookmark
        </button>
        <button className="button" onClick={() => void shareCurrentView()}>
          Share
        </button>
      </footer>
    </aside>
  );
}
