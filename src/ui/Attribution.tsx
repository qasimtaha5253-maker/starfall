import { useStore } from '../state/store';

/**
 * Map-data attribution. Google's Photorealistic 3D Tiles policy requires the
 * Google logo plus the per-tile data providers whenever tiles are on screen.
 */
export function Attribution() {
  const a = useStore((s) => s.attribution);
  if (!a) return null;
  return (
    <div className="attribution" role="contentinfo">
      {a.logo && (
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
      {a.text && <span className="attribution-text">{a.text}</span>}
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
