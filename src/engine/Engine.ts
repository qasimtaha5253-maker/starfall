import { WebGLRenderer } from 'three';
import { useStore } from '../state/store';

/**
 * The 3D engine. Plain TypeScript, independent of React: it owns the WebGL
 * renderer and the animation loop, and publishes telemetry to the Zustand store.
 */
export class Engine {
  readonly renderer: WebGLRenderer;
  private running = false;
  private lastTime = 0;
  private frame = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
    this.renderer.setClearColor(0x000000, 1);
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.renderer.setAnimationLoop(this.tick);
  }

  stop(): void {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
  }

  private resize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
  };

  private tick = (now: number): void => {
    const dt = Math.min((now - this.lastTime) / 1000, 0.1);
    this.lastTime = now;
    this.frame++;
    this.renderer.clear();
    if (this.frame % 30 === 0) useStore.getState().setFps(dt > 0 ? 1 / dt : 0);
  };
}
