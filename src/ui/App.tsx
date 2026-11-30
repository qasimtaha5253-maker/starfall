import { useStore } from '../state/store';

export function App() {
  const fps = useStore((s) => s.fps);
  return (
    <div className="hud">
      <div className="hud-logo">STARFALL</div>
      <div className="hud-fps mono">{fps.toFixed(0)} fps</div>
    </div>
  );
}
