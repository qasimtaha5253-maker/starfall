import type { Engine } from '../engine/Engine';
import type { PinchUpdate } from '../nav/pinchGesture';
import { smoothstep } from '../engine/lod';
import type { DragButton, GestureHandler } from '../nav/InputManager';
import { placeSpec } from '../nav/targets';
import { useStore } from '../state/store';
import { PanoramaSphere } from './PanoramaSphere';
import { StreetViewApi, zoomForWidth, type PanoMetadata } from './streetViewApi';

export type StreetViewStatus = 'off' | 'searching' | 'flying' | 'loading' | 'on' | 'leaving';

/** Height of the Street View camera above the ground (m). */
const EYE_HEIGHT = 2.6;
const FADE_IN_S = 0.9;
const MOVE_S = 0.7;
const MIN_FOV = 25;
const MAX_FOV = 100;

const norm360 = (d: number) => ((d % 360) + 360) % 360;
const angleDiff = (a: number, b: number) => ((a - b + 540) % 360) - 180;

/**
 * Street View: drops to eye level at the nearest panorama (Map Tiles API),
 * cross-fades from the 3D tiles into the 360° panorama rendered in three.js,
 * lets you look around and step between linked panoramas, and flies back up
 * on exit.
 */
export class StreetViewMode implements GestureHandler {
  status: StreetViewStatus = 'off';
  private readonly api: StreetViewApi | null;
  private current: PanoramaSphere | null = null;
  private previous: PanoramaSphere | null = null;
  private fade = 0;
  private heading = 0;
  private pitch = 0;
  private fov = 75;
  private savedFov = 50;
  /** Camera geodetic pose (eased between panoramas). */
  private readonly pose = { lat: 0, lon: 0, alt: 0 };
  private move: { from: { lat: number; lon: number; alt: number }; t: number } | null = null;
  private ground = 0;
  private seq = 0;

  constructor(
    private readonly engine: Engine,
    key: string | undefined,
  ) {
    this.api = key ? new StreetViewApi(key) : null;
  }

  get available(): boolean {
    return this.api !== null;
  }

  get active(): boolean {
    return this.status !== 'off';
  }

  /** The panorama fully covers the view (other layers can be skipped). */
  get opaque(): boolean {
    return this.status === 'on' && this.fade >= 1 && !this.previous && !this.move;
  }

  private publish(extra: Partial<ReturnType<typeof useStore.getState>['streetView']> = {}): void {
    const m = this.current?.meta;
    const s = useStore.getState();
    s.setStreetView({
      status: this.status,
      heading: this.heading,
      links: m?.links ?? [],
      copyright: m?.copyright ?? null,
      date: m?.date ?? null,
      reportLink: m?.reportProblemLink ?? null,
      address: m ? address(m) : null,
      message: null,
      ...extra,
    });
  }

  toggle(): void {
    if (this.active) this.exit();
    else void this.enter();
  }

  /** Finds the panorama nearest to the view centre and drops into it. */
  async enter(at?: { lat: number; lon: number }): Promise<void> {
    const e = this.engine;
    const store = useStore.getState();
    if (!this.api) {
      store.showToast('Street View needs the Google Maps key (VITE_GOOGLE_MAPS_API_KEY).');
      return;
    }
    if (this.active) return;
    const view = e.currentView();
    if (view.frame !== 'earth' || view.alt > 40_000) {
      store.showToast('Zoom in closer to the ground to use Street View.');
      return;
    }
    const seq = ++this.seq;
    this.status = 'searching';
    this.publish({ message: 'Looking for Street View nearby…' });
    e.enterStreetViewMode();
    try {
      const target = at ?? e.viewCentreOnEarth() ?? { lat: view.lat, lon: view.lon };
      let meta = await this.api.nearest(target.lat, target.lon, 60);
      if (!meta) meta = await this.api.nearest(target.lat, target.lon, 400);
      if (seq !== this.seq) return;
      if (!meta) {
        this.reset();
        store.showToast('No Street View imagery here.');
        return;
      }
      const ground = e.earthLayer.groundHeightAt(meta.lat, meta.lng) ?? e.earthLayer.terrainHeight ?? 0;
      this.ground = ground;
      this.heading = view.heading;
      this.pitch = 0;
      this.status = 'flying';
      this.publish({ message: 'Dropping to street level…' });
      const sphere = this.makeSphere(meta, ground);
      this.current = sphere;
      await new Promise<void>((resolve) => {
        e.flyTo(
          `view:${placeSpec({ lat: meta.lat, lon: meta.lng, alt: ground + EYE_HEIGHT, heading: this.heading, pitch: 0 })}`,
          { onArrive: () => resolve() },
        );
        // A cancelled flight (user input) never arrives: bail out after a while.
        const check = () => {
          if (seq !== this.seq) return resolve();
          if (!e.flight.active) return resolve();
          setTimeout(check, 250);
        };
        setTimeout(check, 250);
      });
      if (seq !== this.seq) return;
      // Refine the ground now the tiles below are loaded.
      const g2 = e.earthLayer.groundHeightAt(meta.lat, meta.lng);
      if (g2 !== null) this.ground = g2;
      Object.assign(this.pose, { lat: meta.lat, lon: meta.lng, alt: this.ground + EYE_HEIGHT });
      this.savedFov = e.camera.fovY;
      this.fov = Math.min(MAX_FOV, Math.max(60, this.savedFov));
      this.status = 'loading';
      this.publish({ message: 'Loading panorama…' });
      await sphere.ready;
      if (seq !== this.seq) return;
      this.fade = 0;
      this.status = 'on';
      this.publish();
    } catch (err) {
      console.warn('[starfall] Street View failed', err);
      if (seq === this.seq) {
        this.reset();
        store.showToast('Street View is unavailable right now.');
      }
    }
  }

  private makeSphere(meta: PanoMetadata, ground: number): PanoramaSphere {
    const maxTex = this.engine.renderer.capabilities.maxTextureSize;
    // Detail level: the sharpest zoom whose full image width fits the GPU (and the quality tier).
    const budget = this.engine.quality.tier === 'low' ? 3400 : Math.min(maxTex, 7000);
    const z = Math.min(4, zoomForWidth(meta, budget));
    const s = new PanoramaSphere(meta, this.api!, ground + EYE_HEIGHT, z);
    s.setOpacity(0);
    this.engine.earthOverlay.panoRoot.add(s.group);
    return s;
  }

  /** Steps to a linked panorama (cross-fade + short glide). */
  async moveTo(panoId: string): Promise<void> {
    if (this.status !== 'on' || !this.api) return;
    const seq = this.seq;
    const meta = await this.api.byId(panoId);
    if (!meta || seq !== this.seq || this.status !== 'on') return;
    const ground = this.engine.earthLayer.groundHeightAt(meta.lat, meta.lng) ?? this.ground;
    const next = this.makeSphere(meta, ground);
    await next.ready;
    if (seq !== this.seq || this.status !== 'on') {
      next.dispose();
      return;
    }
    this.previous?.dispose();
    this.previous = this.current;
    this.current = next;
    this.fade = 0;
    this.ground = ground;
    this.move = { from: { ...this.pose }, t: 0 };
    this.publish();
  }

  /** Moves toward the link closest to a compass direction (relative to the view). */
  step(relative: number): void {
    const links = this.current?.meta.links ?? [];
    if (!links.length) return;
    const want = norm360(this.heading + relative);
    let best = links[0];
    for (const l of links)
      if (Math.abs(angleDiff(l.heading, want)) < Math.abs(angleDiff(best.heading, want))) best = l;
    if (Math.abs(angleDiff(best.heading, want)) < 75) void this.moveTo(best.panoId);
  }

  turn(deg: number): void {
    this.heading = norm360(this.heading + deg);
    this.publish();
  }

  /** Fades the panorama out and flies back up. */
  exit(): void {
    if (!this.active) return;
    const wasOn = this.status === 'on' || this.status === 'loading';
    if (!wasOn) {
      // Still searching or dropping in: stop where we are.
      this.engine.cancelFlight();
      this.reset();
      return;
    }
    this.seq++;
    this.status = 'leaving';
    this.publish();
    const { lat, lon } = this.pose;
    const heading = this.heading;
    const ground = this.ground;
    const start = performance.now();
    const fadeOut = () => {
      const t = Math.min(1, (performance.now() - start) / 400);
      this.current?.setOpacity(1 - t);
      if (t < 1) {
        requestAnimationFrame(fadeOut);
        return;
      }
      this.reset();
      // Back up ~130 m and rise to ~220 m above the street, still facing the same way.
      const h = (heading * Math.PI) / 180;
      const back = 0.0012;
      this.engine.flyTo(
        `view:${placeSpec({
          lat: lat - back * Math.cos(h),
          lon: lon - (back * Math.sin(h)) / Math.cos((lat * Math.PI) / 180),
          alt: ground + 220,
          heading,
          pitch: -32,
        })}`,
      );
    };
    requestAnimationFrame(fadeOut);
  }

  /** Ends Street View at once, without the flight back up (the caller flies elsewhere). */
  leaveNow(): void {
    if (this.active) this.reset();
  }

  private reset(): void {
    this.seq++;
    this.status = 'off';
    this.current?.dispose();
    this.previous?.dispose();
    this.current = this.previous = null;
    this.move = null;
    this.engine.camera.fovY = this.savedFov;
    this.engine.leaveStreetViewMode();
    this.publish();
  }

  /** Per-frame: fades and camera pose. Returns true while it controls the camera. */
  update(dt: number): boolean {
    if (this.status === 'searching' || this.status === 'flying') return false;
    if (this.status !== 'on' && this.status !== 'loading') return this.status === 'leaving';
    if (this.status === 'on') {
      this.fade = Math.min(1, this.fade + dt / FADE_IN_S);
      const f = smoothstep(0, 1, this.fade);
      this.current?.setOpacity(f);
      if (this.previous) {
        this.previous.setOpacity(1 - f);
        if (this.fade >= 1) {
          this.previous.dispose();
          this.previous = null;
        }
      }
    }
    if (this.move && this.current) {
      this.move.t = Math.min(1, this.move.t + dt / MOVE_S);
      const k = smoothstep(0, 1, this.move.t);
      const to = { lat: this.current.meta.lat, lon: this.current.meta.lng, alt: this.ground + EYE_HEIGHT };
      this.pose.lat = this.move.from.lat + (to.lat - this.move.from.lat) * k;
      this.pose.lon = this.move.from.lon + (to.lon - this.move.from.lon) * k;
      this.pose.alt = this.move.from.alt + (to.alt - this.move.from.alt) * k;
      if (this.move.t >= 1) this.move = null;
    }
    const e = this.engine;
    e.setEarthView(this.pose.lat, this.pose.lon, this.pose.alt, this.heading, this.pitch);
    e.camera.fovY = this.fov;
    return true;
  }

  // ---------------------------------------------------------------- gestures (look around)

  private lookBy(dx: number, dy: number): void {
    const h = this.engine.canvas.clientHeight || 1;
    // Fingers cover less of the panorama per swipe than a mouse: 1.5× on touch.
    const degPerPx = (this.fov / h) * (this.engine.input.lastPointerType === 'touch' ? 1.5 : 1);
    this.heading = norm360(this.heading - dx * degPerPx);
    this.pitch = Math.max(-85, Math.min(85, this.pitch + dy * degPerPx));
    useStore.getState().setStreetViewHeading(this.heading);
  }

  onDrag(_b: DragButton, _x: number, _y: number, dx: number, dy: number): void {
    if (this.status === 'on' || this.status === 'loading') this.lookBy(dx, dy);
  }

  onPinch(u: PinchUpdate): void {
    if (u.mode === 'zoom') {
      this.fov = Math.max(MIN_FOV, Math.min(MAX_FOV, this.fov / Math.max(0.5, Math.min(2, u.scale))));
    }
  }

  onZoom(amount: number): void {
    this.fov = Math.max(MIN_FOV, Math.min(MAX_FOV, this.fov * Math.exp(-amount * 0.15)));
  }

  onDoubleTap(): void {
    this.step(0);
  }
}

function address(m: PanoMetadata): string | null {
  const parts = m.addressComponents ?? [];
  const route = parts.find((p) => p.types.includes('route'))?.longName;
  const num = parts.find((p) => p.types.includes('street_number'))?.longName;
  const locality = parts.find((p) => p.types.includes('locality'))?.longName;
  const street = route ? (num ? `${num} ${route}` : route) : null;
  return [street, locality].filter(Boolean).join(', ') || null;
}
