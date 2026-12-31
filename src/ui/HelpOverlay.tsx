import { useEffect } from 'react';
import { useStore } from '../state/store';
import { Modal } from './Modal';

type Rows = [string, string][];

const SECTIONS: { title: string; rows: Rows; for?: 'touch' | 'mouse' }[] = [
  {
    title: 'Touch',
    for: 'touch',
    rows: [
      ['Drag', 'Move around'],
      ['Pinch', 'Zoom'],
      ['Twist two fingers', 'Turn'],
      ['Two fingers up / down', 'Tilt'],
      ['Tap', 'Select, and fly to planets'],
      ['Double-tap', 'Fly closer'],
      ['Hold on the ground', 'Street View there'],
    ],
  },
  {
    title: 'Mouse and trackpad',
    for: 'mouse',
    rows: [
      ['Drag', 'Move around'],
      ['Wheel or pinch', 'Zoom'],
      ['Two-finger swipe', 'Move around (trackpad)'],
      ['Right-drag or Shift-drag', 'Tilt and turn'],
      ['Click', 'Select, and fly to planets'],
      ['Double-click', 'Fly closer'],
    ],
  },
  {
    title: 'Keyboard',
    for: 'mouse',
    rows: [
      ['Arrows', 'Turn and tilt; move around far out'],
      ['+ / −', 'Zoom'],
      ['/', 'Search'],
      ['F', 'Free flight on or off'],
      ['P', 'Street View on or off'],
      ['Esc', 'Stop, go back or close'],
      ['?', 'This help'],
    ],
  },
  {
    title: 'Free flight',
    for: 'mouse',
    rows: [
      ['Click the view', 'Steer with the mouse'],
      ['W A S D', 'Move'],
      ['Space / C', 'Up / down'],
      ['Q / E', 'Roll'],
      ['Wheel', 'Throttle'],
      ['Shift', 'Boost ×10'],
    ],
  },
  {
    title: 'Free flight',
    for: 'touch',
    rows: [
      ['Left stick', 'Move'],
      ['Drag the view', 'Look around'],
      ['▲ ▼', 'Up / down'],
      ['THR slider', 'Speed'],
    ],
  },
  {
    title: 'Street View',
    for: 'mouse',
    rows: [
      ['Drag', 'Look around'],
      ['↑ ↓ or W S', 'Step forward / back'],
      ['← → or A D', 'Turn'],
      ['Esc', 'Leave'],
    ],
  },
];

/** Controls and shortcuts, for the kind of device in use. Opens with "?" or from Settings. */
export function HelpOverlay() {
  const open = useStore((s) => s.helpOpen);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t?.matches?.('input:not([type=checkbox], [type=range]), textarea, [contenteditable]');
      if (e.key !== '?' || typing || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      const s = useStore.getState();
      s.setHelpOpen(!s.helpOpen);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!open) return null;
  const device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  return (
    <Modal label="Controls" onClose={() => useStore.getState().setHelpOpen(false)}>
      <h2>Controls</h2>
      <div className="help-cols">
        {SECTIONS.filter((s) => s.for === device).map((s) => (
          <section key={s.title}>
            <h3>{s.title}</h3>
            <dl className="help-list">
              {s.rows.map(([keys, does]) => (
                <div key={keys}>
                  <dt>{keys}</dt>
                  <dd>{does}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
