import { useEffect, useState } from 'react';
import { getEngine } from '../state/engineApi';
import { useStore } from '../state/store';

const ACTIVE = new Set(['on', 'loading', 'leaving']);
const HINT_KEY = 'starfall.streetViewHintShown';

/** Until when the one-time hint is visible (survives the button re-mounting). */
let hintUntil = 0;

function hintVisible(): boolean {
  if (Date.now() < hintUntil) return true;
  if (hintUntil !== 0) return false;
  try {
    if (localStorage.getItem(HINT_KEY)) return false;
    localStorage.setItem(HINT_KEY, '1');
  } catch {
    return false;
  }
  hintUntil = Date.now() + 7000;
  return true;
}

/** One-time hint shown the first time the Street View button appears. */
function StreetViewHint() {
  const [show, setShow] = useState(hintVisible);
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(false), Math.max(0, hintUntil - Date.now()));
    return () => clearTimeout(t);
  }, [show]);
  if (!show) return null;
  return (
    <button
      className="sv-hint glass"
      onClick={() => {
        hintUntil = 1;
        setShow(false);
      }}
    >
      {matchMedia('(pointer: coarse)').matches ? 'Long-press or tap 🚶' : 'Click 🚶 or press P'} for Street
      View
    </button>
  );
}

/** A simple walking-figure icon for the Street View button. */
function WalkerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      <circle cx="12.5" cy="4" r="2.4" fill="currentColor" />
      <path
        d="M10.2 7.6h4.2l1.3 5.2-1.7.4-.9-3.1-.3 3.6 2.1 7.6-1.9.5-2-6.6-1.6 6.6-1.9-.5 1.9-8.3.1-2.9-1.5 2.4-1.6-.9z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Street View button (and hotkey hint), shown near the ground when a Google key is configured. */
export function StreetViewButton() {
  const available = useStore((s) => s.streetViewAvailable);
  const status = useStore((s) => s.streetView.status);
  if (!available || status !== 'off') return null;
  return (
    <>
      <StreetViewHint />
      <button
        className="sv-button glass"
        title="Street View (P)"
        aria-label="Enter Street View"
        onClick={() => void getEngine().streetView.enter()}
      >
        <WalkerIcon />
      </button>
    </>
  );
}

/** Street View controls: exit, links to neighbouring panoramas, status and Google attribution. */
export function StreetViewHud() {
  const sv = useStore((s) => s.streetView);
  if (sv.status === 'off') return null;
  const engine = getEngine();
  const showPano = ACTIVE.has(sv.status);
  return (
    <>
      <button
        className="sv-exit glass"
        onClick={() => engine.streetView.exit()}
        aria-label="Exit Street View"
      >
        ✕ <span>Exit Street View</span>
      </button>
      {(sv.address || sv.date) && showPano && (
        <div className="sv-info glass">
          {sv.address && <div className="sv-address">{sv.address}</div>}
          {sv.date && <div className="sv-date mono">Captured {sv.date}</div>}
        </div>
      )}
      {sv.message && <div className="sv-message glass mono">{sv.message}</div>}
      {sv.status === 'on' && sv.links.length > 0 && (
        <div className="sv-links" aria-label="Move to a nearby panorama">
          {sv.links.map((l) => {
            const rel = ((l.heading - sv.heading + 540) % 360) - 180;
            const r = (rel * Math.PI) / 180;
            const x = Math.sin(r) * 96;
            const y = -Math.cos(r) * 34;
            return (
              <button
                key={l.panoId}
                className="sv-arrow"
                style={{
                  transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${rel.toFixed(1)}deg)`,
                }}
                title={l.text ? `Toward ${l.text}` : 'Move'}
                aria-label={l.text ? `Move toward ${l.text}` : `Move ${Math.round(l.heading)}°`}
                onClick={() => void engine.streetView.moveTo(l.panoId)}
              >
                <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden>
                  <path d="M20 6 L34 30 L20 23 L6 30 Z" />
                </svg>
              </button>
            );
          })}
        </div>
      )}
      {showPano && (
        <div className="sv-attribution" role="contentinfo">
          <span className="attribution-wordmark">Google Maps</span>
          {sv.copyright && <span>{sv.copyright}</span>}
          {sv.reportLink && (
            <a href={sv.reportLink} target="_blank" rel="noreferrer">
              Report a problem with this image
            </a>
          )}
        </div>
      )}
    </>
  );
}
