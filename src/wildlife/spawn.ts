// PURE (no three): rarity tables, caps per quality and the event scheduler for wildlife. The RNG is injected.
import type { Quality } from '../settings.ts';

export type Species = 'fish' | 'dolphins' | 'gulls' | 'stork' | 'manta' | 'shark' | 'whale';
export const SPECIES: readonly Species[] = ['fish', 'dolphins', 'gulls', 'stork', 'manta', 'shark', 'whale'];

export interface Caps {
  /** Concurrent fish schools and fish per school [min, max]. */
  schools: number; fish: readonly [number, number];
  /** Concurrent gull flocks. */
  flocks: number;
  /** Concurrent skinned/morph instances (each owns a mixer). */
  animated: number;
  /** Manta / shark need the see-through water (not on low). */
  deep: boolean;
}
export const CAPS: Record<Quality, Caps> = {
  low: { schools: 1, fish: [4, 6], flocks: 1, animated: 3, deep: false },
  medium: { schools: 2, fish: [8, 12], flocks: 2, animated: 5, deep: true },
  high: { schools: 3, fish: [8, 16], flocks: 2, animated: 6, deep: true },
};

/** Seconds of sailing between events [min, max] (uniform), and how many animated instances one event needs at least. */
export const RULES: Record<Species, { min: number; max: number; need: number }> = {
  fish: { min: 25, max: 50, need: 0 },
  dolphins: { min: 360, max: 720, need: 2 },
  gulls: { min: 70, max: 140, need: 0 },
  stork: { min: 900, max: 1800, need: 1 },
  manta: { min: 600, max: 1300, need: 1 },
  shark: { min: 700, max: 1500, need: 1 },
  whale: { min: 1800, max: 3600, need: 1 },
};

export const WHALE_MIN_ISLAND = 300;
/** Gulls gather within this distance of a shoreline (and are scheduled more often). */
export const GULL_ISLAND_RANGE = 250;
const RETRY = 10;
const NIGHT_DOLPHIN = 0.15;

/** Daylight window for the day-only species (sun is up). */
export const isDay = (hour: number): boolean => { const h = ((hour % 24) + 24) % 24; return h >= 6.5 && h < 18.5; };

export type Active = Record<Species, number>;
export const makeActive = (): Active => ({ fish: 0, dolphins: 0, gulls: 0, stork: 0, manta: 0, shark: 0, whale: 0 });

export interface SpawnCtx {
  hour: number;
  quality: Quality;
  /** Distance from the boat to the nearest island shoreline (Infinity: none known). */
  islandDist: number;
  /** Live actors per species (schools, pods, flocks count as one). */
  active: Active;
  /** Live skinned/morph instances. */
  animated: number;
  /** Species whose models are loaded. */
  ready: Record<Species, boolean>;
}

export function eligible(sp: Species, c: SpawnCtx, rng: () => number): boolean {
  const caps = CAPS[c.quality];
  if (!c.ready[sp]) return false;
  if (RULES[sp].need > 0 && c.animated + RULES[sp].need > caps.animated) return false;
  switch (sp) {
    case 'fish': return c.active.fish < caps.schools;
    case 'dolphins': return c.active.dolphins === 0 && (isDay(c.hour) || rng() < NIGHT_DOLPHIN);
    case 'gulls': return isDay(c.hour) && c.active.gulls < caps.flocks;
    case 'stork': return isDay(c.hour) && c.active.stork === 0;
    case 'manta': case 'shark': return caps.deep && c.active.manta + c.active.shark === 0;
    case 'whale': return c.active.whale === 0 && c.islandDist > WHALE_MIN_ISLAND;
  }
}

export const rollSchool = (rng: () => number, q: Quality): number => {
  const [a, b] = CAPS[q].fish;
  return a + Math.floor(rng() * (b - a + 1));
};
/** 2-4 dolphins, never more than the animated budget left. */
export const rollPod = (rng: () => number, budget: number): number => Math.max(2, Math.min(2 + Math.floor(rng() * 3), budget));
export const rollFlock = (rng: () => number): number => 3 + Math.floor(rng() * 4);

export interface Scheduler {
  /** Advance `dt` seconds; returns the species to spawn now (at most one per tick), or null. */
  tick(dt: number, ctx: SpawnCtx): Species | null;
}

/** `rate` > 1 makes everything proportionally more frequent (debug). */
export function createScheduler(rng: () => number, rate = 1): Scheduler {
  const next: Record<Species, number> = { fish: 3 / rate, dolphins: 0, gulls: 0, stork: 0, manta: 0, shark: 0, whale: 0 };
  const draw = (sp: Species, mul = 1): number => (RULES[sp].min + rng() * (RULES[sp].max - RULES[sp].min)) * mul / rate;
  for (const sp of SPECIES) if (sp !== 'fish') next[sp] = draw(sp) * 0.5; // first one comes sooner
  let t = 0;
  return {
    tick(dt, c) {
      t += dt;
      for (const sp of SPECIES) {
        if (t < next[sp]) continue;
        if (!eligible(sp, c, rng)) { next[sp] = t + RETRY / Math.min(rate, 10); continue; }
        // gulls: much more often near islands, rarer in open sea
        const mul = sp === 'gulls' ? (c.islandDist < GULL_ISLAND_RANGE ? 0.35 : 2) : 1;
        next[sp] = t + draw(sp, mul);
        return sp;
      }
      return null;
    },
  };
}

/** `?wildlife=` value (singular/plural aliases) -> species, or null. */
export function parseSpecies(raw: string | null): Species | null {
  const v = (raw ?? '').trim().toLowerCase();
  const alias: Record<string, Species> = { fish: 'fish', fishes: 'fish', dolphin: 'dolphins', dolphins: 'dolphins', gull: 'gulls', gulls: 'gulls', bird: 'gulls', birds: 'gulls', stork: 'stork', manta: 'manta', shark: 'shark', whale: 'whale', whales: 'whale' };
  return alias[v] ?? null;
}
