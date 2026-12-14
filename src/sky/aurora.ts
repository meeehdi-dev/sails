// PURE aurora schedule (no three): a rare, shared event. A function of world time only, so every player sees the same nights.
// Each lunar cycle (LUNAR_DAYS in-game days) has NIGHTS_PER_CYCLE aurora nights, picked by hash. A night runs from hour 12 to hour 12 and
// the display lasts a random part of it around midnight, fading in and out slowly.
import { DAY_REAL_S, LUNAR_DAYS } from '../world/clock.ts';
import { hash3 } from '../world/rng.ts';
import type { Weather } from './weather.ts';

export const NIGHTS_PER_CYCLE = 3;
const SALT = 0xa0402a;
const FADE = 0.06; // fraction of a night (~1.4 real min)
const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const mod = (v: number, m: number): number => ((v % m) + m) % m;

/** True when the night `n` (whole days since the epoch; the night that starts at noon of day n) has an aurora. */
export function auroraNight(n: number): boolean {
  const cycle = Math.floor(n / LUNAR_DAYS),
    slot = mod(n, LUNAR_DAYS);
  for (let k = 0; k < NIGHTS_PER_CYCLE; k++) if (hash3(cycle, k, SALT) % LUNAR_DAYS === slot) return true;
  return false;
}

/** 0..1 strength of the aurora at world time `worldSec`: 0 outside its window (and by day), eased in and out. */
export function auroraAt(worldSec: number): number {
  const p = worldSec / DAY_REAL_S - 0.5, // 0 = noon
    n = Math.floor(p);
  if (!auroraNight(n)) return 0;
  const u = p - n, // 0..1 across the night, 0.5 = midnight
    half = 0.12 + (hash3(n, 1, SALT) / 4294967296) * 0.08, // half length of the display
    mid = 0.5 + (hash3(n, 2, SALT) / 4294967296 - 0.5) * 0.1;
  return smooth((u - (mid - half)) / FADE) * smooth((mid + half - u) / FADE);
}

/** What the sky shows: the schedule, only while it is dark and the weather is clear (any grey, mist or fog hides it). */
export function auroraShown(level: number, lampFade: number, w: Weather): number {
  const clear = 1 - Math.min(1, w.grey * 2.5 + w.mist + w.fog * 0.5 + w.rain + w.drizzle);
  return level * Math.max(0, clear) * smooth((lampFade - 0.6) / 0.4);
}
