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

export interface StarfallState {
  telemetry: Telemetry;
  setTelemetry: (t: Telemetry) => void;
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
}));
