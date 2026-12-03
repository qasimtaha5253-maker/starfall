import { getEngine } from '../state/engineApi';
import { useStore } from '../state/store';
import { TimePill } from './TimeControls';

const MODES = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'free', label: 'Free-flight' },
] as const;

/** Orbit / Free-flight switcher (bottom centre). */
export function ModeSwitcher() {
  const mode = useStore((s) => s.mode);
  const flying = useStore((s) => s.flying);
  return (
    <div className="mode-switcher">
      <TimePill />
      {flying && (
        <div className="flying glass mono" role="status">
          ➜ {flying}
          <button className="link" onClick={() => getEngine().cancelFlight()}>
            stop
          </button>
        </div>
      )}
      <div className="segmented glass" role="tablist" aria-label="Navigation mode">
        {MODES.map((m) => (
          <button
            key={m.id}
            role="tab"
            aria-selected={mode === m.id}
            className={mode === m.id ? 'active' : ''}
            onClick={() => getEngine().setMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>
    </div>
  );
}
