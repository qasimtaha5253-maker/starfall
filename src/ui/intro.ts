/**
 * The opening intro, which is also the loading screen: a drifting starfield
 * with the STARFALL logotype (markup and critical CSS live in index.html so it
 * paints before the app's code arrives). Once the Earth textures and the star
 * catalogues are in, the logo falls away and the 3D camera falls from deep
 * space into the normal start view (see nav/IntroFall).
 *
 * Shown once per browser session, never for deep links; any tap, click, key
 * or wheel skips it. With reduced motion it is a plain fade.
 */
import type { Engine } from '../engine/Engine';
import { INTRO_DURATION } from '../nav/IntroFall';
import { useSettings } from '../state/settings';

export const INTRO_SEEN_KEY = 'starfall.introSeen';
/** Longest we wait for assets before falling anyway (s). */
export const INTRO_LOAD_TIMEOUT = 12;
/** The logo gets at least this long on screen before it falls (s). */
const MIN_LOGO_TIME = 0.9;

/** First visit this session and not a deep link? */
export function shouldPlayIntro(hash: string, seen: boolean): boolean {
  return hash.length <= 2 && !seen;
}

function introSeen(): boolean {
  try {
    return sessionStorage.getItem(INTRO_SEEN_KEY) !== null;
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    sessionStorage.setItem(INTRO_SEEN_KEY, '1');
  } catch {
    /* storage blocked: it may play again next time */
  }
}

const sleep = (s: number) => new Promise<void>((r) => setTimeout(r, s * 1000));
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Starts the intro if it should play; otherwise removes its markup. */
export function runIntro(engine: Engine): void {
  const el = document.getElementById('intro');
  if (!el) return;
  const root = document.documentElement;
  if (root.classList.contains('no-intro') || !shouldPlayIntro(location.hash, introSeen())) {
    el.remove();
    return;
  }
  markSeen();
  const reduced = useSettings.getState().reduceMotion;
  const started = performance.now();
  root.classList.add('intro-playing');

  const stars = new Starfield(el.querySelector('canvas')!, reduced);
  const fall = reduced ? null : engine.beginIntro();
  let ended = false;

  const cleanup = () => {
    window.removeEventListener('pointerdown', skip, true);
    window.removeEventListener('keydown', skip, true);
    window.removeEventListener('wheel', skip, true);
    root.classList.remove('intro-playing');
  };
  const remove = (afterS: number) =>
    setTimeout(() => {
      stars.stop();
      el.remove();
    }, afterS * 1000);

  function skip(e: Event) {
    if (ended) return;
    ended = true;
    e.preventDefault();
    e.stopPropagation();
    fall?.finish();
    cleanup();
    el!.classList.add('intro-skipped');
    remove(0.3);
  }
  window.addEventListener('pointerdown', skip, true);
  window.addEventListener('keydown', skip, true);
  window.addEventListener('wheel', skip, { capture: true, passive: false });

  void (async () => {
    await Promise.race([engine.assetsReady, sleep(INTRO_LOAD_TIMEOUT)]);
    // Let the first textured frames reach the screen before revealing them.
    await nextFrame();
    await nextFrame();
    const shown = (performance.now() - started) / 1000;
    if (shown < MIN_LOGO_TIME) await sleep(MIN_LOGO_TIME - shown);
    if (ended) return;
    if (!fall) {
      ended = true;
      el.classList.add('intro-fade');
      cleanup();
      remove(0.7);
      return;
    }
    fall.onDone = () => {
      if (ended) return;
      ended = true;
      cleanup();
      remove(0.1);
    };
    stars.warp();
    el.classList.add('intro-falling');
    fall.play();
    // Safety net: the overlay never outlives the fall.
    setTimeout(() => fall.finish(), (INTRO_DURATION + 1) * 1000);
  })();
}

/** A cheap 2D starfield drifting outward from the centre (we are falling in). */
class Starfield {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly pts: { x: number; y: number; z: number; b: number }[] = [];
  private speed = 0.06;
  private targetSpeed = 0.06;
  private raf = 0;
  private last = performance.now();
  private w = 1;
  private h = 1;
  private dpr = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    still: boolean,
  ) {
    this.ctx = canvas.getContext('2d');
    this.resize();
    const n = Math.min(520, Math.round((this.w * this.h) / 2600));
    for (let i = 0; i < n; i++) this.pts.push(this.spawn(Math.random()));
    if (still) this.draw(0);
    else this.raf = requestAnimationFrame(this.frame);
  }

  /** Speeds the stars up as the fall begins. */
  warp(): void {
    this.targetSpeed = 0.9;
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, window.innerWidth);
    this.h = Math.max(1, window.innerHeight);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  private spawn(z: number) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * 1.2;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r, z: 0.05 + z * 0.95, b: 0.35 + Math.random() * 0.65 };
  }

  private frame = (now: number) => {
    const dt = Math.min((now - this.last) / 1000, 0.05);
    this.last = now;
    this.speed += (this.targetSpeed - this.speed) * Math.min(1, dt * 2.5);
    this.draw(dt);
    this.raf = requestAnimationFrame(this.frame);
  };

  private draw(dt: number): void {
    const c = this.ctx;
    if (!c) return;
    if (this.canvas.width !== Math.round(window.innerWidth * this.dpr)) this.resize();
    const { w, h, dpr } = this;
    const cx = (w / 2) * dpr;
    const cy = (h / 2) * dpr;
    const scale = Math.max(w, h) * 0.5 * dpr;
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.lineCap = 'round';
    for (let i = 0; i < this.pts.length; i++) {
      const p = this.pts[i];
      const z0 = p.z;
      p.z -= this.speed * dt * p.z * 1.6 + this.speed * dt * 0.05;
      if (p.z <= 0.02) {
        this.pts[i] = this.spawn(1);
        continue;
      }
      const x = cx + (p.x / p.z) * scale * 0.35;
      const y = cy + (p.y / p.z) * scale * 0.35;
      if (x < -20 || y < -20 || x > this.canvas.width + 20 || y > this.canvas.height + 20) {
        this.pts[i] = this.spawn(1);
        continue;
      }
      const near = 1 - p.z;
      const alpha = Math.min(1, p.b * (0.25 + near * 1.1));
      const size = (0.5 + near * 1.6) * dpr;
      const x0 = cx + (p.x / z0) * scale * 0.35;
      const y0 = cy + (p.y / z0) * scale * 0.35;
      c.strokeStyle = `rgba(225,245,255,${alpha.toFixed(3)})`;
      c.lineWidth = size;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x + 0.01, y);
      c.stroke();
    }
  }
}
