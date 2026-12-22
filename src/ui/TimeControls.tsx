import { useState } from 'react';
import { useStore } from '../state/store';
import { getEngine } from '../state/engineApi';
import {
  DEEP_TIME_YEARS,
  SECONDS_PER_YEAR,
  TIME_RATES,
  formatEpoch,
  formatFromNow,
  formatRate,
} from '../engine/time';
import { EclipseBar, EclipseList } from './EclipseList';

const MS_PER_YEAR = SECONDS_PER_YEAR * 1000;
const LOG_SPAN = Math.log10(DEEP_TIME_YEARS + 1);

/** Slider position (−1…1) ↔ years from now, on a signed log scale so the present gets fine control. */
export function sliderToYears(x: number): number {
  const c = Math.max(-1, Math.min(1, x));
  return Math.sign(c) * (Math.pow(10, Math.abs(c) * LOG_SPAN) - 1);
}

export function yearsToSlider(years: number): number {
  return (Math.sign(years) * Math.log10(Math.abs(years) + 1)) / LOG_SPAN;
}

/** Is the clock anywhere but "now, real time"? */
function offNow(t: { simTime: number; rate: number; paused: boolean; realTime: number }): boolean {
  return t.paused || t.rate !== 1 || Math.abs(t.simTime - t.realTime) > 120_000;
}

/** Time panel: epoch, Now, play / pause, direction, rate presets and a ±1 Myr scrubber. */
export function TimePanel() {
  const t = useStore((s) => s.time);
  // Coming back while visiting an eclipse returns to the list.
  const [eclipses, setEclipses] = useState(() => useStore.getState().eclipse !== null);
  const close = () => useStore.getState().setTimeOpen(false);
  const e = getEngine();
  const forward = t.rate >= 0;
  const absRate = Math.abs(t.rate);
  const yearsFromNow = (t.simTime - t.realTime) / MS_PER_YEAR;
  if (eclipses)
    return (
      <div className="time-panel panel" role="dialog" aria-label="Upcoming eclipses">
        <EclipseList onBack={() => setEclipses(false)} />
      </div>
    );
  return (
    <div className="time-panel panel" role="dialog" aria-label="Time">
      <header className="sheet-head">
        <h2>Time</h2>
        <button className="icon-button" aria-label="Close time controls" onClick={close}>
          ×
        </button>
      </header>
      <div className="time-epoch">
        <div className="time-date mono" aria-live="polite">
          {formatEpoch(t.simTime, t.realTime)}
        </div>
        <div className="time-rel mono">
          {formatFromNow(t.simTime, t.realTime)} · {formatRate(t.rate, t.paused)}
        </div>
      </div>
      <div className="time-row">
        <div className="segmented" role="group" aria-label="Direction">
          <button
            className={!forward ? 'active' : ''}
            aria-pressed={!forward}
            onClick={() => e.setTimeRate(-absRate)}
          >
            ◀ Past
          </button>
          <button
            className={forward ? 'active' : ''}
            aria-pressed={forward}
            onClick={() => e.setTimeRate(absRate)}
          >
            Future ▶
          </button>
        </div>
        <button
          className="time-play"
          aria-label={t.paused ? 'Play' : 'Pause'}
          onClick={() => e.setTimePaused(!t.paused)}
        >
          {t.paused ? '▶' : '❚❚'}
        </button>
        <button className="time-now" onClick={() => e.timeToNow()} disabled={!offNow(t)}>
          Now
        </button>
      </div>
      <div className="time-rates" role="group" aria-label="Speed">
        {TIME_RATES.map((r) => (
          <button
            key={r.rate}
            className={Math.abs(absRate - r.rate) < 1e-6 * r.rate && !t.paused ? 'active' : ''}
            onClick={() => e.setTimeRate(forward ? r.rate : -r.rate)}
          >
            {r.label}
          </button>
        ))}
      </div>
      <button className="eclipse-open" onClick={() => setEclipses(true)}>
        <span>Upcoming eclipses</span>
        <span aria-hidden="true">›</span>
      </button>
      <label className="time-scrub">
        <span className="layers-hint">Jump through time (±1 million years)</span>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.001}
          value={yearsToSlider(yearsFromNow)}
          aria-valuetext={formatEpoch(t.simTime, t.realTime)}
          onChange={(ev) => {
            e.setTimePaused(true);
            e.setSimTime(Date.now() + sliderToYears(Number(ev.target.value)) * MS_PER_YEAR);
          }}
        />
        <span className="time-ticks mono" aria-hidden="true">
          <span>−1 Myr</span>
          <span>−1000 yr</span>
          <span>now</span>
          <span>+1000 yr</span>
          <span>+1 Myr</span>
        </span>
      </label>
      {(t.solarHeld || t.atLimit) && (
        <p className="time-note">
          {t.atLimit
            ? 'Stopped at the ±1 million-year limit. '
            : !t.paused && Math.abs(t.rate) > 86_400
              ? 'Planets and Earth’s spin hold still above 1 day/s so the sky stays steady. '
              : ''}
          {t.solarHeld &&
            `Solar System shown at ${formatEpoch(t.solarTime, t.realTime)} (planet positions are computed for 1000 BCE – 5000 CE).`}
        </p>
      )}
      <p className="time-note">
        Stars move with their measured proper motions and radial velocities (Hipparcos via HYG, Gaia DR3).
        Over a million years the constellations drift apart.
      </p>
    </div>
  );
}

/** Small epoch chip above the mode switcher whenever the clock is not "now, real time". */
export function TimePill() {
  const t = useStore((s) => s.time);
  const open = useStore((s) => s.timeOpen);
  const eclipse = useStore((s) => s.eclipse);
  // While the clock is around the eclipse being visited, its own bar takes the pill's place.
  if (eclipse && t.simTime > eclipse.start - 43_200_000 && t.simTime < eclipse.end + 43_200_000)
    return <EclipseBar eclipse={eclipse} />;
  if (!offNow(t) || open) return null;
  return (
    <div className="time-pill glass mono" role="status">
      <button className="link time-pill-open" onClick={() => useStore.getState().setTimeOpen(true)}>
        ◷ {formatEpoch(t.simTime, t.realTime)} · {formatRate(t.rate, t.paused)}
      </button>
      <button className="link" onClick={() => getEngine().timeToNow()}>
        Now
      </button>
    </div>
  );
}
