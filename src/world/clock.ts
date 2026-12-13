// PURE shared world clock: every player derives hour, day and moon from the same wall-clock time.
// WORLD_EPOCH_MS is permanent once the server ships (changing it breaks all server data).
export const WORLD_EPOCH_MS = Date.UTC(2026, 0, 1);
/** Real seconds per in-game day (24 real minutes). */
export const DAY_REAL_S = 1440;
/**
 * The moon cycles through its phases every 30 in-game days (12 real hours), close to the real 29.5-day month.
 * NOTE: this was 8 before, so changing it shifts the moon phase (and the festival nights) for every player: the clock is shared.
 */
export const LUNAR_DAYS = 30;

export interface WorldClock {
  /** Seconds since WORLD_EPOCH_MS. */
  worldSec: number;
  /** 0..24, 0 = midnight. */
  hour: number;
  /** Whole in-game days since the epoch. */
  day: number;
  /** Lunar phase 0..1 (0 new, 0.5 full). */
  moon: number;
  night: boolean;
}

const NIGHT_SIN = -0.02 * Math.sqrt(1 + 0.45 * 0.45);
const mod = (v: number, m: number): number => ((v % m) + m) % m;

/** Fill `out` with the world clock at wall-clock time `ms` (epoch milliseconds, plus any offset). */
export function worldClock(ms: number, out: WorldClock): WorldClock {
  const worldSec = (ms - WORLD_EPOCH_MS) / 1000;
  const days = worldSec / DAY_REAL_S;
  out.worldSec = worldSec;
  out.day = Math.floor(days);
  out.hour = mod(days, 1) * 24;
  out.moon = mod(days / LUNAR_DAYS, 1);
  // Same threshold as the sky's lampFade = 0.5 (sky/time.ts: sun elevation e = -0.02, e = sin(a) / sqrt(1 + 0.45^2)).
  out.night = Math.sin(((out.hour - 6) / 24) * Math.PI * 2) < NIGHT_SIN;
  return out;
}

/**
 * Debug offset (ms) that puts the clock at `hour` (0..24) and/or near lunar phase `moon` (0..1) right now.
 * The moon is quantised to whole days (error <= 1/16 of a cycle) because hour and moon are coupled.
 */
export function debugOffsetMs(nowMs: number, hour: number | null, moon: number | null): number {
  const cur = (nowMs - WORLD_EPOCH_MS) / 1000 / DAY_REAL_S;
  const frac = hour === null ? mod(cur, 1) : mod(hour, 24) / 24;
  const day =
    moon === null
      ? Math.floor(cur)
      : Math.floor(cur / LUNAR_DAYS) * LUNAR_DAYS + mod(Math.round(mod(moon, 1) * LUNAR_DAYS - frac), LUNAR_DAYS);
  return (day + frac - cur) * DAY_REAL_S * 1000;
}
