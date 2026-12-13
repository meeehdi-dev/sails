import { DEFAULT_BOAT, isBoatId } from './boat/catalog.ts';
import { BITE_ASSISTS, type BiteAssist } from './fishing/bite.ts';
// Pure user settings: shape, defaults and sanitizing of untrusted data (no DOM).
export type Quality = 'low' | 'medium' | 'high';
export const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];
export const DPR_CAPS: readonly number[] = [1, 1.5, 2];

export interface Settings {
  quality: Quality;
  dprCap: number;
  volume: { master: number; ambience: number; sfx: number; music: number };
  /** Silences everything without touching the volume sliders. */
  muted: boolean;
  invertOrbit?: boolean;
  showHints: boolean;
  /** Boat catalog id. */
  boat: string;
  /** Accessibility: how long a bite waits for the press (quick 1.5 s, relaxed 4 s) or the fish is caught for you. */
  biteAssist: BiteAssist;
  /** A banner about a minute before a moon festival begins. */
  festivalReminder: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'high',
  dprCap: 2,
  volume: { master: 0.5, ambience: 1, sfx: 1, music: 1 },
  muted: false,
  showHints: true,
  boat: DEFAULT_BOAT,
  biteAssist: 'normal',
  festivalReminder: true,
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown, lo: number, hi: number, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

export function sanitizeSettings(raw: unknown): Settings {
  const o = isObj(raw) ? raw : {};
  const v = isObj(o.volume) ? o.volume : {};
  const d = DEFAULT_SETTINGS;
  const s: Settings = {
    quality: QUALITIES.find((q) => q === o.quality) ?? d.quality,
    dprCap: num(o.dprCap, 1, 2, d.dprCap),
    volume: {
      master: num(v.master, 0, 1, d.volume.master),
      ambience: num(v.ambience, 0, 1, d.volume.ambience),
      sfx: num(v.sfx, 0, 1, d.volume.sfx),
      music: num(v.music, 0, 1, d.volume.music),
    },
    muted: bool(o.muted, d.muted),
    showHints: bool(o.showHints, d.showHints),
    boat: isBoatId(o.boat) ? o.boat : d.boat,
    biteAssist: BITE_ASSISTS.find((a) => a === o.biteAssist) ?? d.biteAssist,
    festivalReminder: bool(o.festivalReminder, d.festivalReminder),
  };
  if (typeof o.invertOrbit === 'boolean') s.invertOrbit = o.invertOrbit;
  return s;
}
