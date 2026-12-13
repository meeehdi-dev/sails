// PURE festival calendar (no three, no DOM; the server will share it). Each of the 12 city themes owns one night of the
// 30-in-game-day moon cycle (night 0 = new moon, 15 = full moon), so it celebrates once per cycle (12 real hours) for one night
// (~12 real minutes), at the same moment for every player. 18 of the 30 nights have no festival.
import { DAY_REAL_S, LUNAR_DAYS, WORLD_EPOCH_MS } from './clock.ts';
import { THEME_IDS, type ThemeId } from './themes.ts';

export interface FestivalInfo {
  /** Night of the lunar cycle 0..LUNAR_DAYS-1 (0 new moon, 15 full moon) it falls on. */
  night: number;
  name: string;
  /** One line for the almanac. */
  line: string;
  /** Which recorded sound the city plays while it celebrates (audio/city.ts). */
  sound: 'fireworks' | 'bonfire' | null;
}

export const FESTIVALS: Record<ThemeId, FestivalInfo> = {
  mossbottom: { night: 0, name: 'Firefly Ball', line: 'Fireflies by the thousand and not one lamp lit.', sound: null },
  puerto: {
    night: 3,
    name: 'Carnaval de la Luna',
    line: 'A lantern parade and bright strings over every street.',
    sound: 'fireworks',
  },
  kyklades: {
    night: 5,
    name: 'Name-day Lights',
    line: 'Torches on the whitewashed steps and rockets over the bay.',
    sound: 'fireworks',
  },
  motu: { night: 8, name: 'Night of Torches', line: 'The whole village walks the shore with fire.', sound: 'bonfire' },
  lagoon: { night: 10, name: 'Floating Lanterns', line: 'Paper lanterns drift out over the lagoon.', sound: null },
  fjord: {
    night: 12,
    name: 'Midnight Bonfire',
    line: 'A great fire on the beach, and torches up the hill.',
    sound: 'bonfire',
  },
  sakura: {
    night: 15,
    name: 'Tsukimi Lanterns',
    line: 'Full moon, pink lantern strings and paper boats on the water.',
    sound: null,
  },
  qasr: { night: 17, name: 'Night of a Thousand Lamps', line: 'Every dome wears gold lamps until dawn.', sound: null },
  celtic: { night: 20, name: 'Samhain Fires', line: 'Tall bonfires and a shower of sparks.', sound: 'bonfire' },
  sahel: {
    night: 22,
    name: 'Drum-fire Market',
    line: 'Fires in the market square and the drums go all night.',
    sound: 'bonfire',
  },
  cogworth: {
    night: 25,
    name: 'Gaslight Fireworks',
    line: 'Brass lamps along every pier and rockets from the clock tower.',
    sound: 'fireworks',
  },
  neon: { night: 28, name: 'Light Parade', line: 'A river of neon circles the whole city.', sound: 'fireworks' },
};

/** Themes per lunar night, in THEME_IDS order (mostly empty). */
export const BY_NIGHT: readonly (readonly ThemeId[])[] = Array.from({ length: LUNAR_DAYS }, (_, n) =>
  THEME_IDS.filter((t) => FESTIVALS[t].night === n),
);
/** One moon cycle in real seconds. */
export const CYCLE_S = LUNAR_DAYS * DAY_REAL_S;

// Night limits, the same crossing as clock.ts (sun elevation -0.02): hours after the midnight that starts the dusk day.
const A = Math.asin(-0.02 * Math.sqrt(1 + 0.45 * 0.45));
export const NIGHT_START_H = 18 - (12 * A) / Math.PI;
export const NIGHT_END_H = 30 + (12 * A) / Math.PI;
const mod = (v: number, m: number): number => ((v % m) + m) % m;
/** The night that begins on the evening of in-game `day` runs from here to nightEndSec. */
export const nightStartSec = (day: number): number => (day + NIGHT_START_H / 24) * DAY_REAL_S;
export const nightEndSec = (day: number): number => (day + NIGHT_END_H / 24) * DAY_REAL_S;
/** Lunar night of the night that begins on `day`: the same as round(moon * LUNAR_DAYS) % LUNAR_DAYS during the whole night. */
export const lunarNight = (day: number): number => mod(day + 1, LUNAR_DAYS);

/** Fills `out` with the themes celebrating at `worldSec` (empty by day). */
export function festivalAt(worldSec: number, out: ThemeId[]): ThemeId[] {
  out.length = 0;
  const day = Math.floor(worldSec / DAY_REAL_S);
  for (let d = day - 1; d <= day; d++) {
    if (worldSec < nightStartSec(d) || worldSec >= nightEndSec(d)) continue;
    for (const t of BY_NIGHT[lunarNight(d)]!) out.push(t);
  }
  return out;
}

export interface Upcoming {
  theme: ThemeId;
  /** World seconds. */
  start: number;
  end: number;
  active: boolean;
  /** Real seconds until it starts (0 once it has). */
  in: number;
}

/** The next `n` festivals (the ones under way now first), in start order; ties keep THEME_IDS order. */
export function nextFestivals(worldSec: number, n: number): Upcoming[] {
  const out: Upcoming[] = [];
  const day = Math.floor(worldSec / DAY_REAL_S);
  for (let d = day - 1; d < day + LUNAR_DAYS + 2 && out.length < n; d++) {
    const start = nightStartSec(d),
      end = nightEndSec(d);
    if (end <= worldSec) continue;
    for (const theme of BY_NIGHT[lunarNight(d)]!) {
      if (out.length >= n) break;
      out.push({ theme, start, end, active: start <= worldSec, in: Math.max(0, start - worldSec) });
    }
  }
  return out;
}

/** The start (world seconds) of a night that begins within `lead` s and was not yet announced (`lastStart`); -1 when none. */
export function reminderDue(worldSec: number, lead: number, lastStart: number): number {
  const day = Math.floor(worldSec / DAY_REAL_S);
  for (let d = day; d <= day + 1; d++) {
    const s = nightStartSec(d);
    if (s > worldSec && s - worldSec <= lead && s !== lastStart) return s;
  }
  return -1;
}

/** "45 s", "12 min 05 s", "2 h 07 min". */
export function countdownText(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`;
}

/** Debug offset (ms) that puts the world clock at 23:00 of a `theme` festival night (the nearest one to now). */
export function festivalOffsetMs(nowMs: number, theme: ThemeId): number {
  const cur = (nowMs - WORLD_EPOCH_MS) / 1000;
  let d = Math.floor(cur / DAY_REAL_S);
  while (lunarNight(d) !== FESTIVALS[theme].night) d++;
  return ((d + 23 / 24) * DAY_REAL_S - cur) * 1000;
}
