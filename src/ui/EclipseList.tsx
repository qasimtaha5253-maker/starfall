import { useMemo, useState } from 'react';
import {
  eclipseTitle,
  eclipsesAfter,
  eclipsesBefore,
  formatDuration,
  formatLatLon,
  type Eclipse,
  type EclipseFilter,
} from '../engine/eclipses';
import { formatEpoch } from '../engine/time';
import { getEngine } from '../state/engineApi';
import { useStore } from '../state/store';

const PAGE = 8;
const FILTERS: { id: EclipseFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'solar', label: 'Solar' },
  { id: 'lunar', label: 'Lunar' },
];

/** Small picture of the eclipse at its greatest: the Sun behind the Moon, or the Moon in Earth's shadow. */
function EclipseIcon({ e }: { e: Eclipse }) {
  if (e.body === 'lunar') {
    const fill = { total: '#b4532f', partial: '#cfd3d8', penumbral: '#a3a7ad', annular: '#cfd3d8' }[e.kind];
    return (
      <svg className="eclipse-icon" viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="10" fill={fill} />
        {e.kind === 'partial' && <path d="M16 6a10 10 0 0 1 0 20a14 14 0 0 0 0-20z" fill="#3a1c14" />}
      </svg>
    );
  }
  return (
    <svg className="eclipse-icon" viewBox="0 0 32 32" aria-hidden="true">
      {e.kind === 'total' && <circle cx="16" cy="16" r="14.5" fill="#fff4d6" opacity="0.28" />}
      <circle cx="16" cy="16" r="11" fill="#ffd98a" />
      <circle
        cx={e.kind === 'partial' ? 22 : 16}
        cy={e.kind === 'partial' ? 12 : 16}
        r={e.kind === 'annular' ? 8.6 : 10.6}
        fill="#0b1018"
      />
    </svg>
  );
}

function detail(e: Eclipse): string {
  if (e.body === 'lunar') {
    if (e.kind === 'total') return `Moon fully in Earth’s shadow for ${formatDuration(e.centralSeconds)}`;
    if (e.kind === 'partial')
      return `${Math.max(1, Math.round((e.obscuration ?? 0) * 100))}% of the Moon in the dark shadow`;
    return 'Only a faint shading of the Moon';
  }
  if (e.lat === undefined || e.lon === undefined) return 'The Moon covers part of the Sun near a pole';
  const city = getEngine().nearestCity(e.lat, e.lon, 600);
  const where = `${city ? `near ${city}, ` : ''}${formatLatLon(e.lat, e.lon)}`;
  return `${e.kind === 'total' ? 'Totality' : 'Ring of fire'} up to ${formatDuration(e.centralSeconds)} · ${where}`;
}

/** Upcoming solar and lunar eclipses from the simulated date on; choosing one flies there at its peak. */
export function EclipseList({ onBack }: { onBack: () => void }) {
  const [filter, setFilter] = useState<EclipseFilter>('all');
  // The list starts at the date shown when it opens, not at the eclipse being visited.
  const [from, setFrom] = useState(() => {
    const s = useStore.getState();
    return s.eclipse ? s.eclipseListFrom : s.time.solarTime;
  });
  const active = useStore((s) => s.eclipse);
  const list = useMemo(() => {
    try {
      return eclipsesAfter(from, PAGE, filter);
    } catch (e) {
      console.warn('Eclipse search failed', e);
      return [];
    }
  }, [from, filter]);

  const visit = (e: Eclipse) => {
    useStore.getState().setEclipseListFrom(from);
    getEngine().flyToEclipse(e);
    useStore.getState().setTimeOpen(false);
  };

  return (
    <>
      <header className="sheet-head">
        <button className="icon-button" aria-label="Back to time controls" onClick={onBack}>
          ‹
        </button>
        <h2>Upcoming eclipses</h2>
        <button
          className="icon-button"
          aria-label="Close eclipse list"
          onClick={() => useStore.getState().setTimeOpen(false)}
        >
          ×
        </button>
      </header>
      <div className="segmented eclipse-filter" role="group" aria-label="Kind of eclipse">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            className={filter === f.id ? 'active' : ''}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <ul className="eclipse-list">
        {list.map((e) => (
          <li key={`${e.body}${e.peak}`}>
            <button
              className={`eclipse-item${active?.peak === e.peak ? ' active' : ''}`}
              onClick={() => visit(e)}
            >
              <EclipseIcon e={e} />
              <span className="eclipse-text">
                <span className="eclipse-title">{eclipseTitle(e)}</span>
                <span className="eclipse-date mono">{formatEpoch(e.peak, e.peak)}</span>
                <span className="eclipse-detail">{detail(e)}</span>
              </span>
            </button>
          </li>
        ))}
        {list.length === 0 && <li className="time-note">No eclipses could be computed for this date.</li>}
      </ul>
      <div className="time-row eclipse-pages">
        <button
          className="time-now"
          disabled={list.length === 0}
          onClick={() => {
            const prev = eclipsesBefore(list[0].peak, PAGE, filter);
            if (prev.length > 0) setFrom(prev[0].start - 1);
          }}
        >
          ‹ Earlier
        </button>
        <button
          className="time-now"
          disabled={list.length === 0}
          onClick={() => setFrom(list[list.length - 1].end + 1)}
        >
          Later ›
        </button>
      </div>
      <p className="time-note">
        Times are for greatest eclipse. The view opens there with the clock paused; press ▶ to watch the
        shadow move. In a total lunar eclipse the red Moon is drawn brighter than it would look by eye.
      </p>
    </>
  );
}

/** Bar shown while visiting an eclipse: what it is, the clock, play / pause and back to now. */
export function EclipseBar({ eclipse }: { eclipse: Eclipse }) {
  const t = useStore((s) => s.time);
  const open = useStore((s) => s.timeOpen);
  if (open) return null;
  return (
    <div className="eclipse-bar glass" role="status">
      <button
        className="eclipse-play"
        aria-label={t.paused ? 'Play eclipse' : 'Pause eclipse'}
        onClick={() => (t.paused ? getEngine().playEclipse() : getEngine().setTimePaused(true))}
      >
        {t.paused ? '▶' : '❚❚'}
      </button>
      <button className="eclipse-info" onClick={() => useStore.getState().setTimeOpen(true)}>
        <span className="eclipse-title">{eclipseTitle(eclipse)}</span>
        <span className="eclipse-date mono">{formatEpoch(t.simTime, t.simTime)}</span>
      </button>
      <button className="link" onClick={() => getEngine().timeToNow()}>
        Now
      </button>
    </div>
  );
}
