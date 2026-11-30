import { create } from 'zustand';

export interface StarfallState {
  fps: number;
  setFps: (fps: number) => void;
}

export const useStore = create<StarfallState>()((set) => ({
  fps: 0,
  setFps: (fps) => set({ fps }),
}));
