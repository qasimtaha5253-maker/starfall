import { create } from 'zustand';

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
  distanceFromEarth: number;
  distanceFromSun: number;
  fps: number;
  layers: number;
  /** Simulation time, ms since epoch. */
  simTime: number;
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
}

const OVERLAYS_KEY = 'starfall.overlays';

function loadOverlays(): Overlays {
  const def: Overlays = { borders: true, cities: true, streets: true, realisticLighting: false };
  try {
    return { ...def, ...JSON.parse(localStorage.getItem(OVERLAYS_KEY) ?? '{}') };
  } catch {
    return def;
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
  mode: 'orbit' | 'free' | 'tour' | 'streetview';
  setMode: (m: 'orbit' | 'free' | 'tour' | 'streetview') => void;
  /** Name of the flight destination while flying, else null. */
  flying: string | null;
  setFlying: (name: string | null) => void;
  /** Free-flight throttle 0..1. */
  throttle: number;
  setThrottle: (t: number) => void;
  /** Tour picker visibility. */
  tourMenuOpen: boolean;
  setTourMenuOpen: (open: boolean) => void;
  /** Side drawers / dialogs. */
  bookmarksOpen: boolean;
  setBookmarksOpen: (open: boolean) => void;
  creditsOpen: boolean;
  setCreditsOpen: (open: boolean) => void;
  /** Earth overlay toggles (layer menu), persisted locally. */
  overlays: Overlays;
  setOverlay: (key: keyof Overlays, on: boolean) => void;
  /** OpenStreetMap-derived labels are on screen (attribution required). */
  osmVisible: boolean;
  setOsmVisible: (v: boolean) => void;
  layersOpen: boolean;
  setLayersOpen: (open: boolean) => void;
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
  tourMenuOpen: false,
  setTourMenuOpen: (tourMenuOpen) => set({ tourMenuOpen }),
  bookmarksOpen: false,
  setBookmarksOpen: (bookmarksOpen) =>
    set(bookmarksOpen ? { bookmarksOpen, layersOpen: false } : { bookmarksOpen }),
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
  setOsmVisible: (osmVisible) => set((s) => (s.osmVisible === osmVisible ? s : { osmVisible })),
  layersOpen: false,
  setLayersOpen: (layersOpen) => set(layersOpen ? { layersOpen, bookmarksOpen: false } : { layersOpen }),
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
