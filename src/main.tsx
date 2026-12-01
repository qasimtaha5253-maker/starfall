import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Engine } from './engine/Engine';
import { App } from './ui/App';
import { setEngine } from './state/engineApi';
import { initDeepLinks } from './state/deeplinkSync';
import './ui/styles.css';

const canvas = document.getElementById('starfall-canvas') as HTMLCanvasElement;
const engine = new Engine(canvas);
setEngine(engine);
engine.start();
initDeepLinks(engine);
if (import.meta.env.DEV) (window as unknown as { __starfall: Engine }).__starfall = engine;

createRoot(document.getElementById('ui-root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
