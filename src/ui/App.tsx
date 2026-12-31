import { useStore } from '../state/store';
import { COMOVING_FROM, formatDistanceString, formatSpeedString } from '../engine/units';
import { Attribution, DevNotice } from './Attribution';
import { FreeFlightControls } from './FreeFlightControls';
import { ModeSwitcher } from './ModeSwitcher';
import { SearchBar } from './SearchBar';
import { InfoPanel } from './InfoPanel';
import { BookmarksDrawer } from './BookmarksDrawer';
import { CreditsPanel } from './CreditsPanel';
import { HelpOverlay } from './HelpOverlay';
import { Toolbar } from './Toolbar';
import { StarColorLegend } from './StarColors';
import { StreetViewButton, StreetViewHud } from './StreetView';
import { ErrorBoundary } from './ErrorBoundary';
import { Diagnostics } from './Diagnostics';
import { getEngine } from '../state/engineApi';
import type { ReactNode } from 'react';

/** The altitude / speed / frame / fps readout is a debugging aid: shown only with `?diag`. */
const SHOW_READOUT = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag');

const noteError = (e: Error) => {
  try {
    getEngine().diag.lastError = e.message.slice(0, 120);
  } catch {
    /* engine not ready */
  }
};

/** Each panel recovers on its own: one failing component never takes the rest of the UI with it. */
function Safe({ name, children }: { name: string; children: ReactNode }) {
  return (
    <ErrorBoundary name={name} onError={noteError}>
      {children}
    </ErrorBoundary>
  );
}

export function App() {
  const t = useStore((s) => s.telemetry);
  const streetView = useStore((s) => s.streetView.status !== 'off');
  return (
    <div className="hud">
      <div className="hud-logo">STARFALL</div>
      <Safe name="search">
        <SearchBar />
      </Safe>
      <Safe name="toolbar">
        <Toolbar />
      </Safe>
      <DevNotice />
      <Safe name="star-legend">
        <StarColorLegend />
      </Safe>
      <Safe name="attribution">
        <Attribution />
      </Safe>
      <Safe name="bookmarks">
        <BookmarksDrawer />
      </Safe>
      <Safe name="info">
        <InfoPanel />
      </Safe>
      <Safe name="credits">
        <CreditsPanel />
      </Safe>
      <Safe name="help">
        <HelpOverlay />
      </Safe>
      <Safe name="streetview">
        <StreetViewButton />
        <StreetViewHud />
      </Safe>
      <Safe name="controls">
        <FreeFlightControls />
        <ModeSwitcher />
      </Safe>
      <Diagnostics />
      {SHOW_READOUT && (
        <div className="hud-debug mono" hidden={streetView}>
          <div>
            ALT {formatDistanceString(t.altitude)}
            {t.altitude >= COMOVING_FROM && <span className="hud-note"> comoving</span>}
          </div>
          <div>SPD {formatSpeedString(t.speed)}</div>
          <div>REF {t.nearestBody}</div>
          <div>FRM {t.frame}</div>
          {t.lat !== null && t.lon !== null && (
            <div>
              {t.lat.toFixed(4)}°, {t.lon.toFixed(4)}°
            </div>
          )}
          <div>
            HDG {t.heading.toFixed(0)}° PIT {t.pitch.toFixed(0)}°
          </div>
          <div>
            {t.fps.toFixed(0)} fps · {t.layers} layers
          </div>
        </div>
      )}
    </div>
  );
}
