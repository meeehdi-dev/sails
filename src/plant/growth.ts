// PURE plant growth (no three, no DOM, no clock of its own): one stage per local calendar day on which you sailed >= 5 min.
// Watering (once a day) only makes the plant fuller; nothing here can kill it. Every function returns a new pot (or the same one).
export const STAGES = ['seed', 'sprout', 'leaves', 'bud', 'flower', 'seeds'] as const;
export const LAST_STAGE = STAGES.length - 1;
/** Sailing seconds needed on a date for the plant to grow a stage. */
export const SAIL_SEC = 300;
/** Waterings counted for fullness (at most one per date). */
export const MAX_WATER = 8;
const DAY_MS = 86_400_000;
/** A clock that goes back by up to this many days (a trip west, a bad NTP sync) is the same day, not a new one. */
const BACK_DAYS = 2;

export interface Pot {
  /** Species id, or null for an empty pot. */
  species: string | null;
  /** Index into STAGES. */
  stage: number;
  /** Local date index (days since 1970 in the local zone) the daily fields below belong to. */
  day: number;
  /** Seconds sailed on that date (kept with the pot: several sessions a day add up, an empty pot counts too). */
  sec: number;
  /** This date's growth was already paid out. */
  grown: boolean;
  /** Watered on that date (by hand or by rain). */
  watered: boolean;
  /** Dates watered since planting, capped. */
  water: number;
}

export const emptyPot = (): Pot => ({
  species: null,
  stage: 0,
  day: 0,
  sec: 0,
  grown: false,
  watered: false,
  water: 0,
});

/** Local date index of `ms`; `tzMin` is Date.getTimezoneOffset() at that moment (minutes, positive west of UTC). */
export const localDay = (ms: number, tzMin: number): number => Math.floor((ms - tzMin * 60_000) / DAY_MS);

/** The date a pot lives on at `day`: normally `day`, but a small step back keeps the old date. */
const dateOf = (p: Pot, day: number): number => (day < p.day && p.day - day <= BACK_DAYS ? p.day : day);

/** Moves the pot onto today's date, clearing the daily fields when the date changed. */
function roll(p: Pot, day: number): Pot {
  if (!Number.isFinite(day)) return p;
  const d = dateOf(p, Math.floor(day));
  return d === p.day ? p : { ...p, day: d, sec: 0, grown: false, watered: false };
}

/** Plant a seed: its first stage waits for the next date sailed (today's growth counts as paid). */
export const plant = (p: Pot, species: string, day: number): Pot => ({
  ...roll(p, day),
  species,
  stage: 0,
  grown: true,
  watered: false,
  water: 0,
});

/** Time passes: `sailedSec` real seconds under sail at local date `day`. */
export function advance(p: Pot, day: number, sailedSec: number): Pot {
  if (!Number.isFinite(day)) return p;
  let q = roll(p, day);
  const s = Number.isFinite(sailedSec) ? Math.min(Math.max(sailedSec, 0), 3600) : 0;
  if (s > 0) q = { ...q, sec: Math.min(q.sec + s, DAY_MS / 1000) };
  if (q.species !== null && !q.grown && q.sec >= SAIL_SEC)
    q = { ...q, grown: true, stage: Math.min(q.stage + 1, LAST_STAGE) };
  return q;
}

export const canWater = (p: Pot, day: number): boolean => p.species !== null && !roll(p, day).watered;

export function water(p: Pot, day: number): Pot {
  const q = roll(p, day);
  return q.species === null || q.watered ? q : { ...q, watered: true, water: Math.min(q.water + 1, MAX_WATER) };
}

/** 0..2: how lush the plant looks (3 waterings per level). Also the extra blooms (1 + lush) and the seeds you gather. */
export const lush = (p: Pot): 0 | 1 | 2 => (p.water >= 6 ? 2 : p.water >= 3 ? 1 : 0);

/** Gather the seeds: the pot empties (its date state stays). Null unless the plant is at its last stage. */
export function harvest(p: Pot): { pot: Pot; seeds: number } | null {
  if (p.species === null || p.stage < LAST_STAGE) return null;
  return { pot: { ...p, species: null, stage: 0, watered: false, water: 0 }, seeds: 1 + lush(p) };
}
