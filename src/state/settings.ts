import { create } from 'zustand';
import { isQualityTier, type QualityTier } from '../engine/quality';

/** What the user chose: a fixed tier, or let the app decide. */
export type QualityChoice = 'auto' | QualityTier;

const QUALITY_KEY = 'starfall.quality';
const AUTO_TIER_KEY = 'starfall.autoTier';
/** Also read by the inline script in index.html. */
const MOTION_KEY = 'starfall.reduceMotion';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}

const media =
  typeof matchMedia === 'undefined' ? null : (matchMedia('(prefers-reduced-motion: reduce)') ?? null);

/** `?quality=low|medium|high` wins over the saved choice (and is not saved). */
function initialChoice(): QualityChoice {
  const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('quality');
  if (isQualityTier(q)) return q;
  const saved = read(QUALITY_KEY);
  return isQualityTier(saved) ? saved : 'auto';
}

/** The tier automatic quality settled on last time. */
export function savedAutoTier(): QualityTier | null {
  const t = read(AUTO_TIER_KEY);
  return isQualityTier(t) ? t : null;
}

export interface SettingsState {
  quality: QualityChoice;
  setQuality: (q: QualityChoice) => void;
  /** The tier in use now. */
  tier: QualityTier;
  setTier: (t: QualityTier) => void;
  /** Fades instead of flights, no sliding panels. Follows the system until set here. */
  reduceMotion: boolean;
  setReduceMotion: (on: boolean) => void;
}

export const useSettings = create<SettingsState>()((set, get) => ({
  quality: initialChoice(),
  setQuality: (quality) => {
    write(QUALITY_KEY, quality);
    set({ quality });
  },
  tier: 'medium',
  setTier: (tier) => {
    if (get().quality === 'auto') write(AUTO_TIER_KEY, tier);
    set({ tier });
  },
  reduceMotion: read(MOTION_KEY) ? read(MOTION_KEY) === '1' : (media?.matches ?? false),
  setReduceMotion: (reduceMotion) => {
    write(MOTION_KEY, reduceMotion ? '1' : '0');
    set({ reduceMotion });
  },
}));

media?.addEventListener?.('change', (e) => {
  if (read(MOTION_KEY) === null) useSettings.setState({ reduceMotion: e.matches });
});
