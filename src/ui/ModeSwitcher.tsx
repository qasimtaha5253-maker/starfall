import { getEngine } from '../state/engineApi';
import { useStore } from '../state/store';

const MODES = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'free', label: 'Free-flight' },
  { id: 'tour', label: 'Tour' },
] as const;

/** Orbit / Free-flight / Tour switcher (bottom centre). */
export function ModeSwitcher() {
  const mode = useStore((s) => s.mode);
  const flying = useStore((s) => s.flying);
  return (
    <div className="mode-switcher">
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
            onClick={() =>
              m.id === 'tour' ? useStore.getState().setTourMenuOpen(true) : getEngine().setMode(m.id)
            }
          >
            {m.label}
          </button>
        ))}
      </div>
    </div>
  );
}
