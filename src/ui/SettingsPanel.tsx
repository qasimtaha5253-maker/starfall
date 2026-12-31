import { useStore } from '../state/store';
import { useSettings, type QualityChoice } from '../state/settings';
import { installApp, useInstall } from '../pwa/install';

const QUALITY: { value: QualityChoice; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];
const TIER_NAMES = { low: 'Low', medium: 'Medium', high: 'High' };

function InstallRow() {
  const state = useInstall((s) => s.state);
  if (state === 'installed' || state === 'unavailable') return null;
  return (
    <>
      <div className="layers-section mono">App</div>
      <div className="settings-group">
        <span className="layers-name">Install Starfall</span>
        <span className="layers-hint">
          {state === 'ios'
            ? 'In Safari, tap Share, then “Add to Home Screen”.'
            : 'Opens like an app, full screen, and works offline.'}
        </span>
        {state === 'ready' && (
          <button className="button wide" onClick={() => void installApp()}>
            Install
          </button>
        )}
      </div>
    </>
  );
}

/** Settings drawer: quality, motion, installing, and the way to the controls and credits. */
export function SettingsPanel() {
  const { quality, setQuality, tier, reduceMotion, setReduceMotion } = useSettings();
  const s = useStore.getState();
  const openAndClose = (open: (v: boolean) => void) => () => {
    s.setSettingsOpen(false);
    open(true);
  };
  return (
    <div className="layers-menu settings panel" role="dialog" aria-label="Settings">
      <header className="sheet-head">
        <h2>Settings</h2>
        <button className="icon-button" aria-label="Close settings" onClick={() => s.setSettingsOpen(false)}>
          ×
        </button>
      </header>
      <div className="settings-group">
        <span className="layers-name">Quality</span>
        <div className="segments" role="radiogroup" aria-label="Quality">
          {QUALITY.map(({ value, label }) => (
            <button
              key={value}
              role="radio"
              aria-checked={quality === value}
              className={quality === value ? 'active' : ''}
              onClick={() => setQuality(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="layers-hint">
          {quality === 'auto'
            ? `Adjusts to how fast this device draws. Now: ${TIER_NAMES[tier]}.`
            : 'Star count, glow, sharpness and map detail.'}
        </span>
      </div>
      <label className="layers-item">
        <input type="checkbox" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} />
        <span>
          <span className="layers-name">Reduce motion</span>
          <span className="layers-hint">Fades to the destination instead of flying there</span>
        </span>
      </label>
      <InstallRow />
      <div className="layers-section mono">About</div>
      <div className="settings-group">
        <button className="button wide" onClick={openAndClose(s.setHelpOpen)}>
          Controls and shortcuts
        </button>
        <button className="button wide" onClick={openAndClose(s.setCreditsOpen)}>
          Credits and licences
        </button>
      </div>
    </div>
  );
}
