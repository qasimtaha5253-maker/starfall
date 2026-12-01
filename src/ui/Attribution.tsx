import { useStore } from '../state/store';

/**
 * Map-data attribution. Google's Photorealistic 3D Tiles policy requires the
 * Google logo plus the per-tile data providers whenever tiles are on screen.
 */
export function Attribution() {
  const a = useStore((s) => s.attribution);
  const osm = useStore((s) => s.osmVisible);
  const sv = useStore((s) => s.streetView.status);
  // In Street View the panorama's own attribution replaces the map credits.
  if ((!a && !osm) || sv === 'on' || sv === 'loading' || sv === 'leaving') return null;
  return (
    <div className="attribution" role="contentinfo">
      {osm && (
        <span className="attribution-osm">
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap contributors
          </a>{' '}
          ·{' '}
          <a href="https://openfreemap.org" target="_blank" rel="noreferrer">
            OpenFreeMap
          </a>{' '}
          <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">
            © OpenMapTiles
          </a>
        </span>
      )}
      {a?.logo && (
        <img
          className="attribution-logo"
          src={`${import.meta.env.BASE_URL}attribution/google-logo.svg`}
          alt="Google"
          onError={(e) => {
            // Fallback wordmark if the official asset has not been added.
            const span = document.createElement('span');
            span.className = 'attribution-wordmark';
            span.textContent = 'Google';
            e.currentTarget.replaceWith(span);
          }}
        />
      )}
      {a?.text && <span className="attribution-text">{a.text}</span>}
    </div>
  );
}

export function DevNotice() {
  const notice = useStore((s) => s.devNotice);
  if (!notice) return null;
  return (
    <div className="dev-notice" role="status">
      <span className="dev-notice-tag">DEV</span> {notice}
    </div>
  );
}
