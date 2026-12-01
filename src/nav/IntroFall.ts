/**
 * The opening "fall": the camera drops from deep space, looking straight down
 * at the start point, into the normal start view (Earth orbit above Toronto),
 * turning slowly as it falls. Its last pose is exactly the start view, so the
 * hand-off to the orbit controller has no jump.
 */

/** The normal start view: 20 000 km above Toronto, looking straight down, north up. */
export const START_VIEW = { lat: 43.6426, lon: -79.3871, altitude: 20_000_000 } as const;

/** Where the fall starts: about six Moon distances out, Earth a speck. */
export const INTRO_FROM_ALTITUDE = 2.4e9;
/** Heading at the start of the fall (deg); it unwinds to 0 (north up). */
export const INTRO_TURN_DEG = 70;
/** Length of the fall (s). */
export const INTRO_DURATION = 3.2;

export interface IntroCamera {
  setEarthView(lat: number, lon: number, altitude: number, heading: number, pitch: number): void;
  setInitialView(): void;
}

/** Ease-out: fast at first, settling softly into orbit. */
export function introEase(u: number): number {
  const c = Math.min(Math.max(u, 0), 1);
  return 1 - (1 - c) ** 3;
}

/** Altitude (m) and heading (deg) at progress u ∈ [0, 1]. */
export function introPose(u: number): { altitude: number; heading: number } {
  const e = introEase(u);
  const a0 = Math.log(INTRO_FROM_ALTITUDE);
  const a1 = Math.log(START_VIEW.altitude);
  return { altitude: Math.exp(a0 + (a1 - a0) * e), heading: INTRO_TURN_DEG * (1 - e) };
}

export class IntroFall {
  private t = 0;
  private playing = false;
  private done = false;
  /** Called once when the fall ends (played out or finished early). */
  onDone: (() => void) | null = null;

  constructor(
    private readonly cam: IntroCamera,
    readonly duration = INTRO_DURATION,
  ) {
    this.apply(0);
  }

  get active(): boolean {
    return !this.done;
  }

  /** Starts the fall (until then the camera holds at the starting point). */
  play(): void {
    this.playing = true;
  }

  /** Advances the fall; returns false once it is over. */
  update(dt: number): boolean {
    if (this.done) return false;
    if (this.playing) this.t += dt;
    const u = this.t / this.duration;
    if (u >= 1) {
      this.finish();
      return false;
    }
    this.apply(u);
    return true;
  }

  /** Ends the fall now, at the start view. */
  finish(): void {
    if (this.done) return;
    this.done = true;
    this.cam.setInitialView();
    this.onDone?.();
  }

  private apply(u: number): void {
    const p = introPose(u);
    this.cam.setEarthView(START_VIEW.lat, START_VIEW.lon, p.altitude, p.heading, -90);
  }
}
