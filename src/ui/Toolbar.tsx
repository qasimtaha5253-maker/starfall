import { useStore, type Overlays } from '../state/store';
import { shareCurrentView } from './InfoPanel';
import { TimePanel } from './TimeControls';
import { StarColorPicker } from './StarColors';
import { SettingsPanel } from './SettingsPanel';

const OVERLAY_ITEMS: { key: keyof Overlays; label: string; hint: string; section?: string }[] = [
  { key: 'borders', label: 'Borders', hint: 'Countries, coastlines, provinces', section: 'Earth' },
  { key: 'cities', label: 'Cities & places', hint: 'Cities, towns, neighbourhoods' },
  { key: 'streets', label: 'Street names', hint: 'OpenStreetMap, near the ground' },
  {
    key: 'constellationLines',
    label: 'Constellation figures',
    hint: 'Stick figures that move with the stars',
    section: 'Sky',
  },
  { key: 'constellationNames', label: 'Constellation names', hint: 'The 88 IAU constellations' },
  {
    key: 'constellationBoundaries',
    label: 'Constellation boundaries',
    hint: 'Official IAU borders on the sky',
  },
  { key: 'equatorialGrid', label: 'Equatorial grid', hint: 'Right ascension and declination (J2000)' },
  { key: 'eclipticGrid', label: 'Ecliptic grid', hint: 'The plane of Earth’s orbit' },
  { key: 'galacticGrid', label: 'Galactic grid', hint: 'Galactic longitude and latitude' },
  {
    key: 'spacecraft',
    label: 'Spacecraft',
    hint: 'ISS, Hubble, JWST, Voyagers, Gaia',
    section: 'Space',
  },
  { key: 'spacecraftPaths', label: 'Spacecraft orbits', hint: 'Orbits and trajectories' },
  {
    key: 'relativity',
    label: 'Relativistic effects',
    hint: 'Free flight near light speed: the sky crowds ahead, bluer and brighter',
  },
  {
    key: 'realisticLighting',
    label: 'Realistic lighting',
    hint: 'True darkness at night (off: readable night, auto-exposure)',
    section: 'Display',
  },
  { key: 'starGlow', label: 'Star glow', hint: 'Glow, spikes and lens flare around bright stars' },
];

/** Layer menu: Earth overlays, sky overlays and display options. */
function LayersMenu() {
  const overlays = useStore((s) => s.overlays);
  const setOverlay = useStore((s) => s.setOverlay);
  return (
    <div className="layers-menu panel" role="menu" aria-label="Map layers">
      <header className="sheet-head">
        <h2>Layers</h2>
        <button
          className="icon-button"
          aria-label="Close layers"
          onClick={() => useStore.getState().setLayersOpen(false)}
        >
          ×
        </button>
      </header>
      {OVERLAY_ITEMS.map((o) => [
        o.section ? (
          <div key={`${o.key}-section`} className="layers-section mono">
            {o.section}
          </div>
        ) : null,
        <label key={o.key} className="layers-item" role="menuitemcheckbox" aria-checked={overlays[o.key]}>
          <input
            type="checkbox"
            checked={overlays[o.key]}
            onChange={(e) => setOverlay(o.key, e.target.checked)}
          />
          <span>
            <span className="layers-name">{o.label}</span>
            <span className="layers-hint">{o.hint}</span>
          </span>
        </label>,
        o.key === 'galacticGrid' ? (
          <div key="star-colors" className="layers-colors">
            <span className="layers-name">Star colours</span>
            <StarColorPicker />
          </div>
        ) : null,
      ])}
    </div>
  );
}

/** Top-right buttons, the panels they open, and the toast line. */
export function Toolbar() {
  const bookmarksOpen = useStore((s) => s.bookmarksOpen);
  const layersOpen = useStore((s) => s.layersOpen);
  const timeOpen = useStore((s) => s.timeOpen);
  const settingsOpen = useStore((s) => s.settingsOpen);
  const toast = useStore((s) => s.toast);
  const s = useStore.getState();
  return (
    <>
      <nav className="toolbar" aria-label="Tools">
        <button
          className={`tool glass${layersOpen ? ' active' : ''}`}
          aria-pressed={layersOpen}
          aria-haspopup="menu"
          title="Map layers"
          onClick={() => s.setLayersOpen(!layersOpen)}
        >
          ◫<span className="tool-label">Layers</span>
        </button>
        <button
          className={`tool glass${timeOpen ? ' active' : ''}`}
          aria-pressed={timeOpen}
          title="Time: travel ±1 million years"
          onClick={() => s.setTimeOpen(!timeOpen)}
        >
          ◷<span className="tool-label">Time</span>
        </button>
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
          className={`tool glass${settingsOpen ? ' active' : ''}`}
          aria-pressed={settingsOpen}
          title="Settings, controls and credits"
          onClick={() => s.setSettingsOpen(!settingsOpen)}
        >
          ⚙&#xFE0E;<span className="tool-label">Settings</span>
        </button>
      </nav>
      {layersOpen && <LayersMenu />}
      {timeOpen && <TimePanel />}
      {settingsOpen && <SettingsPanel />}
      {toast && (
        <div className="toast glass mono" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
