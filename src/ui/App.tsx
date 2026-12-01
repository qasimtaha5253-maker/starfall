import { useStore } from '../state/store';
import { formatDistanceString, formatSpeedString } from '../engine/units';
import { Attribution, DevNotice } from './Attribution';
import { FreeFlightControls } from './FreeFlightControls';
import { ModeSwitcher } from './ModeSwitcher';
import { SearchBar } from './SearchBar';
import { InfoPanel } from './InfoPanel';
import { BookmarksDrawer } from './BookmarksDrawer';
import { CreditsPanel } from './CreditsPanel';
import { Toolbar } from './Toolbar';
import { StreetViewButton, StreetViewHud } from './StreetView';

/** Minimal Phase-1 readout; the full sci-fi HUD arrives in Phase 8. */
export function App() {
  const t = useStore((s) => s.telemetry);
  const streetView = useStore((s) => s.streetView.status !== 'off');
  return (
    <div className="hud">
      <div className="hud-logo">STARFALL</div>
      <SearchBar />
      <Toolbar />
      <DevNotice />
      <Attribution />
      <BookmarksDrawer />
      <InfoPanel />
      <CreditsPanel />
      <StreetViewButton />
      <StreetViewHud />
      <FreeFlightControls />
      <ModeSwitcher />
      <div className="hud-debug mono" hidden={streetView}>
        <div>ALT {formatDistanceString(t.altitude)}</div>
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
    </div>
  );
}
