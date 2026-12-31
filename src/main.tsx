import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Engine } from './engine/Engine';
import { App } from './ui/App';
import { setEngine } from './state/engineApi';
import { initDeepLinks } from './state/deeplinkSync';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { installViewportGuard } from './ui/viewportGuard';
import { runIntro } from './ui/intro';
import { registerServiceWorker } from './pwa/register';
import './pwa/install';
import './ui/styles.css';

const canvas = document.getElementById('starfall-canvas') as HTMLCanvasElement;
const engine = new Engine(canvas);
setEngine(engine);
engine.start();
runIntro(engine);
initDeepLinks(engine);
registerServiceWorker(engine.assetsReady);
if (import.meta.env.DEV) (window as unknown as { __starfall: Engine }).__starfall = engine;

const uiRoot = document.getElementById('ui-root')!;
installViewportGuard([uiRoot, document.getElementById('labels-root')!]);

createRoot(uiRoot).render(
  <StrictMode>
    <ErrorBoundary name="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
