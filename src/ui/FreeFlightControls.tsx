import { useEffect, useRef, useState } from 'react';
import { getEngine } from '../state/engineApi';
import { useStore } from '../state/store';
import { gamma } from '../engine/relativity';
import { formatSpeedString } from '../engine/units';

/**
 * On-screen free-flight controls for touch devices: a virtual joystick (move),
 * a throttle slider and up/down thrusters. Looking around is a drag anywhere
 * else on the view.
 */
export function FreeFlightControls() {
  const mode = useStore((s) => s.mode);
  const throttle = useStore((s) => s.throttle);
  const [coarse, setCoarse] = useState(() => matchMedia('(pointer: coarse)').matches);
  useEffect(() => {
    const mq = matchMedia('(pointer: coarse)');
    const on = () => setCoarse(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  if (mode !== 'free') return null;
  return (
    <div className="ff-controls">
      {coarse ? (
        <>
          <Joystick />
          <div className="ff-right">
            <Thruster dir={1} label="▲" />
            <Thruster dir={-1} label="▼" />
          </div>
        </>
      ) : (
        <FlightHint />
      )}
      <FlightSpeed />
      <label className="ff-throttle glass">
        <span className="mono">THR</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={throttle}
          aria-label="Throttle"
          onChange={(e) => getEngine().free.setThrottle(Number(e.target.value))}
        />
      </label>
    </div>
  );
}

/** Until the view is clicked the mouse is a normal pointer; afterwards it steers. */
function FlightHint() {
  const [steering, setSteering] = useState(() => document.pointerLockElement !== null);
  useEffect(() => {
    const on = () => setSteering(document.pointerLockElement !== null);
    document.addEventListener('pointerlockchange', on);
    return () => document.removeEventListener('pointerlockchange', on);
  }, []);
  return steering ? (
    <>
      <div className="ff-reticle" aria-hidden="true" />
      <div className="ff-hint glass mono">
        Mouse steers · WASD move · Space/C up/down · Q/E roll · Shift boost · wheel throttle · Esc frees the
        mouse
      </div>
    </>
  ) : (
    <div className="ff-hint ff-hint-click glass">Click the view to steer with the mouse</div>
  );
}

/** Speed readout; near light speed also the β and γ the view is drawn for. */
function FlightSpeed() {
  const speed = useStore((s) => s.telemetry.flightSpeed);
  const beta = useStore((s) => s.telemetry.beta);
  const on = useStore((s) => s.overlays.relativity);
  return (
    <div className="ff-speed glass mono" aria-label="Speed">
      <span>{formatSpeedString(speed)}</span>
      {on && beta > 0.05 && (
        <span className="ff-beta">
          seen at {beta.toFixed(2)} c · γ {gamma(beta).toFixed(2)}
        </span>
      )}
    </div>
  );
}

function Joystick() {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const active = useRef<number | null>(null);
  const update = (e: React.PointerEvent) => {
    const el = base.current!;
    const r = el.getBoundingClientRect();
    const R = r.width / 2;
    let x = (e.clientX - (r.left + R)) / R;
    let y = (e.clientY - (r.top + R)) / R;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    setKnob({ x, y });
    const free = getEngine().free;
    free.stick.x = x;
    free.stick.y = -y;
  };
  const end = () => {
    active.current = null;
    setKnob({ x: 0, y: 0 });
    const free = getEngine().free;
    free.stick.x = 0;
    free.stick.y = 0;
  };
  return (
    <div
      ref={base}
      className="ff-joystick glass"
      role="application"
      aria-label="Movement joystick"
      onPointerDown={(e) => {
        e.stopPropagation();
        active.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        update(e);
      }}
      onPointerMove={(e) => active.current === e.pointerId && update(e)}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <div className="ff-knob" style={{ transform: `translate(${knob.x * 34}px, ${knob.y * 34}px)` }} />
    </div>
  );
}

function Thruster({ dir, label }: { dir: 1 | -1; label: string }) {
  const set = (v: number) => {
    getEngine().free.lift = v;
  };
  return (
    <button
      className="ff-thruster glass"
      aria-label={dir > 0 ? 'Thrust up' : 'Thrust down'}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        set(dir);
      }}
      onPointerUp={() => set(0)}
      onPointerCancel={() => set(0)}
    >
      {label}
    </button>
  );
}
