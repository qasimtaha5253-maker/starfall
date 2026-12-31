import { STAR_COLOR_MODES, type StarColorMode } from '../layers/stars/starColors';
import { create } from 'zustand';
import type { Eclipse } from '../engine/eclipses';

/** Live camera/scene telemetry published by the engine at ~10 Hz. */
export interface Telemetry {
  /** Metres above the nearest surface. */
  altitude: number;
  nearestBody: string;
  /** Human-readable reference frame. */
  frame: string;
  lat: number | null;
  lon: number | null;
  /** Degrees, 0 = north. */
  heading: number;
  /** Degrees, −90 = looking straight down. */
  pitch: number;
  /** m/s relative to the nearest body. */
  speed: number;
  /** Free flight: speed the controls ask for (m/s) and the β = v/c the view is drawn for. */
  flightSpeed: number;
  /** The star field is being drawn (not hidden by daylight, the ground or distance). */
  starsVisible: boolean;
  beta: number;
  distanceFromEarth: number;
  distanceFromSun: number;
  fps: number;
  layers: number;
  /** Simulation time, ms since epoch. */
  simTime: number;
}

/** Simulation clock state published by the engine (~10 Hz). */
export interface TimeState {
  /** Simulated time, Unix ms (may be far outside the `Date` range). */
  simTime: number;
  /** Simulated seconds per real second (negative = backwards). */
  rate: number;
  paused: boolean;
  /** The Solar System is not at the simulated time (fast playback or beyond its range). */
  solarHeld: boolean;
  /** Time the Solar System is shown at, Unix ms. */
  solarTime: number;
  /** The clock stopped at the ±1 million-year limit. */
  atLimit: boolean;
  /** The real present when this was published, Unix ms. */
  realTime: number;
}

export interface TilesAttribution {
  source: 'google' | 'imagery';
  logo: boolean;
  text: string;
}

export interface StreetViewUi {
  status: 'off' | 'searching' | 'flying' | 'loading' | 'on' | 'leaving';
  /** View heading (deg) — link arrows are drawn relative to it. */
  heading: number;
  links: { panoId: string; heading: number; text?: string }[];
  copyright: string | null;
  date: string | null;
  reportLink: string | null;
  address: string | null;
  message: string | null;
}

export interface Overlays {
  borders: boolean;
  cities: boolean;
  streets: boolean;
  /** True darkness at night (off: Google-Earth-like readable night + auto-exposure). */
  realisticLighting: boolean;
  /** Constellation stick figures, IAU boundaries and names. */
  constellationLines: boolean;
  constellationBoundaries: boolean;
  constellationNames: boolean;
  equatorialGrid: boolean;
  eclipticGrid: boolean;
  galacticGrid: boolean;
  /** Spacecraft icons and labels, and their orbits / trajectories. */
  spacecraft: boolean;
  spacecraftPaths: boolean;
  /** Aberration, Doppler shift and beaming in free flight. */
  relativity: boolean;
  /** Glow, diffraction spikes and lens flare around bright stars and the Sun. */
  starGlow: boolean;
}

const OVERLAYS_KEY = 'starfall.overlays';

function loadOverlays(): Overlays {
  const def: Overlays = {
    borders: true,
    cities: true,
    streets: true,
    realisticLighting: false,
    constellationLines: false,
    constellationBoundaries: false,
    constellationNames: false,
    equatorialGrid: false,
    eclipticGrid: false,
    galacticGrid: false,
    spacecraft: true,
    spacecraftPaths: true,
    relativity: true,
    starGlow: true,
  };
  try {
    return { ...def, ...JSON.parse(localStorage.getItem(OVERLAYS_KEY) ?? '{}') };
  } catch {
    return def;
  }
}

const STAR_COLOR_KEY = 'starfall.starColorMode';

function loadStarColorMode(): StarColorMode {
  try {
    const m = localStorage.getItem(STAR_COLOR_KEY) as StarColorMode;
    return STAR_COLOR_MODES.includes(m) ? m : 'real';
  } catch {
    return 'real';
  }
}

export interface StarfallState {
  telemetry: Telemetry;
  setTelemetry: (t: Telemetry) => void;
  /** Data attribution for whatever map tiles are on screen (null when none). */
  attribution: TilesAttribution | null;
  setAttribution: (a: TilesAttribution | null) => void;
  /** Developer notice (e.g. missing API key). */
  devNotice: string | null;
  setDevNotice: (n: string | null) => void;
  /** Selected object id ("body:mars", "star:123", …) or null. */
  selection: string | null;
  setSelection: (id: string | null) => void;
  /** Navigation mode. */
  mode: 'orbit' | 'free' | 'streetview';
  setMode: (m: 'orbit' | 'free' | 'streetview') => void;
  /** Name of the flight destination while flying, else null. */
  flying: string | null;
  setFlying: (name: string | null) => void;
  /** Free-flight throttle 0..1. */
  throttle: number;
  setThrottle: (t: number) => void;
  /** Side drawers / dialogs. */
  bookmarksOpen: boolean;
  setBookmarksOpen: (open: boolean) => void;
  /** Settings drawer, and the controls / shortcuts help. */
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  helpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  creditsOpen: boolean;
  setCreditsOpen: (open: boolean) => void;
  /** Earth overlay toggles (layer menu), persisted locally. */
  overlays: Overlays;
  setOverlay: (key: keyof Overlays, on: boolean) => void;
  /** OpenStreetMap-derived labels are on screen (attribution required). */
  osmVisible: boolean;
  /** What the colours of the stars show, persisted locally. */
  starColorMode: StarColorMode;
  setStarColorMode: (m: StarColorMode) => void;
  setOsmVisible: (v: boolean) => void;
  layersOpen: boolean;
  setLayersOpen: (open: boolean) => void;
  time: TimeState;
  setTime: (t: TimeState) => void;
  /** The eclipse being visited from the "Upcoming eclipses" list. */
  eclipse: Eclipse | null;
  setEclipse: (e: Eclipse | null) => void;
  /** Date the eclipse list started from when that eclipse was chosen (Unix ms). */
  eclipseListFrom: number;
  setEclipseListFrom: (ms: number) => void;
  timeOpen: boolean;
  setTimeOpen: (open: boolean) => void;
  /** Street View mode UI state. */
  streetView: StreetViewUi;
  setStreetView: (s: StreetViewUi) => void;
  setStreetViewHeading: (heading: number) => void;
  /** Whether the pegman is offered (close enough to the ground, key present). */
  streetViewAvailable: boolean;
  setStreetViewAvailable: (v: boolean) => void;
  /** Short transient message ("Link copied"). */
  toast: string | null;
  showToast: (msg: string) => void;
}

export const useStore = create<StarfallState>()((set) => ({
  telemetry: {
    altitude: 0,
    nearestBody: 'Earth',
    frame: '',
    lat: null,
    lon: null,
    heading: 0,
    pitch: -90,
    speed: 0,
    flightSpeed: 0,
    starsVisible: false,
    beta: 0,
    distanceFromEarth: 0,
    distanceFromSun: 0,
    fps: 0,
    layers: 0,
    simTime: Date.now(),
  },
  setTelemetry: (telemetry) => set({ telemetry }),
  attribution: null,
  setAttribution: (a) =>
    set((s) => (s.attribution?.text === a?.text && s.attribution?.logo === a?.logo ? s : { attribution: a })),
  devNotice: null,
  setDevNotice: (devNotice) => set({ devNotice }),
  selection: null,
  setSelection: (selection) => set({ selection }),
  mode: 'orbit',
  setMode: (mode) => set({ mode }),
  flying: null,
  setFlying: (flying) => set({ flying }),
  throttle: 0.5,
  setThrottle: (throttle) => set({ throttle }),
  bookmarksOpen: false,
  setBookmarksOpen: (bookmarksOpen) =>
    set(
      bookmarksOpen
        ? { bookmarksOpen, layersOpen: false, timeOpen: false, settingsOpen: false }
        : { bookmarksOpen },
    ),
  settingsOpen: false,
  setSettingsOpen: (settingsOpen) =>
    set(
      settingsOpen
        ? { settingsOpen, layersOpen: false, bookmarksOpen: false, timeOpen: false }
        : { settingsOpen },
    ),
  helpOpen: false,
  setHelpOpen: (helpOpen) => set({ helpOpen }),
  creditsOpen: false,
  setCreditsOpen: (creditsOpen) => set({ creditsOpen }),
  overlays: loadOverlays(),
  setOverlay: (key, on) =>
    set((s) => {
      const overlays = { ...s.overlays, [key]: on };
      try {
        localStorage.setItem(OVERLAYS_KEY, JSON.stringify(overlays));
      } catch {
        /* private mode */
      }
      return { overlays };
    }),
  osmVisible: false,
  starColorMode: loadStarColorMode(),
  setStarColorMode: (starColorMode) => {
    try {
      localStorage.setItem(STAR_COLOR_KEY, starColorMode);
    } catch {
      /* private mode */
    }
    set({ starColorMode });
  },
  setOsmVisible: (osmVisible) => set((s) => (s.osmVisible === osmVisible ? s : { osmVisible })),
  layersOpen: false,
  setLayersOpen: (layersOpen) =>
    set(
      layersOpen
        ? { layersOpen, bookmarksOpen: false, timeOpen: false, settingsOpen: false }
        : { layersOpen },
    ),
  time: {
    simTime: Date.now(),
    rate: 1,
    paused: false,
    solarHeld: false,
    solarTime: Date.now(),
    atLimit: false,
    realTime: Date.now(),
  },
  setTime: (time) =>
    set((s) => {
      const o = s.time;
      const same =
        o.rate === time.rate &&
        o.paused === time.paused &&
        o.solarHeld === time.solarHeld &&
        o.atLimit === time.atLimit &&
        Math.abs(o.simTime - time.simTime) < 1_000 &&
        Math.abs(o.solarTime - time.solarTime) < 1_000;
      return same ? s : { time };
    }),
  eclipse: null,
  setEclipse: (eclipse) => set({ eclipse }),
  eclipseListFrom: 0,
  setEclipseListFrom: (eclipseListFrom) => set({ eclipseListFrom }),
  timeOpen: false,
  setTimeOpen: (timeOpen) =>
    set(timeOpen ? { timeOpen, layersOpen: false, bookmarksOpen: false, settingsOpen: false } : { timeOpen }),
  streetView: {
    status: 'off',
    heading: 0,
    links: [],
    copyright: null,
    date: null,
    reportLink: null,
    address: null,
    message: null,
  },
  setStreetView: (streetView) => set({ streetView }),
  setStreetViewHeading: (heading) =>
    set((s) =>
      Math.abs(s.streetView.heading - heading) < 0.5 ? s : { streetView: { ...s.streetView, heading } },
    ),
  streetViewAvailable: false,
  setStreetViewAvailable: (v) => set((s) => (s.streetViewAvailable === v ? s : { streetViewAvailable: v })),
  toast: null,
  showToast: (toast) => {
    set({ toast });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => set({ toast: null }), 2200);
  },
}));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
