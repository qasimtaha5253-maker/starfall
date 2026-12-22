import { useStore } from '../state/store';
import { STAR_COLOR_SCALES, type StarColorMode } from '../layers/stars/starColors';

const MODES: { mode: StarColorMode; label: string }[] = [
  { mode: 'real', label: 'Real' },
  { mode: 'distance', label: 'Distance' },
  { mode: 'speed', label: 'Speed' },
  { mode: 'temperature', label: 'Temperature' },
  { mode: 'magnitude', label: 'Magnitude' },
];

/** Layer-menu row of buttons: what the colours of the stars show. */
export function StarColorPicker() {
  const current = useStore((s) => s.starColorMode);
  const setMode = useStore((s) => s.setStarColorMode);
  return (
    <div className="star-colors" role="radiogroup" aria-label="Star colours">
      {MODES.map(({ mode, label }) => (
        <button
          key={mode}
          role="radio"
          aria-checked={mode === current}
          className={mode === current ? 'active' : ''}
          onClick={() => setMode(mode)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Colour scale for the current mode, while there are stars to see. */
export function StarColorLegend() {
  const mode = useStore((s) => s.starColorMode);
  const visible = useStore((s) => s.telemetry.starsVisible);
  const viewMode = useStore((s) => s.mode);
  if (mode === 'real' || !visible || viewMode === 'streetview') return null;
  const s = STAR_COLOR_SCALES[mode];
  return (
    <div
      className={`star-legend glass${viewMode === 'free' ? ' in-flight' : ''}`}
      role="img"
      aria-label={`Star colours: ${s.title}, ${s.ticks[0]} to ${s.ticks[4]} ${s.unit}`}
    >
      <div className="star-legend-title">{s.title}</div>
      <div
        className="star-legend-bar"
        style={{ background: `linear-gradient(90deg, ${s.stops.join(', ')})` }}
      />
      <div className="star-legend-ticks mono">
        {s.ticks.map((t) => (
          <span key={t}>{t >= 10000 ? `${t / 1000}k` : t.toString().replace('-', '−')}</span>
        ))}
      </div>
      <div className="star-legend-unit">
        {s.unit}
        {s.note && ` · ${s.note}`}
      </div>
    </div>
  );
}
