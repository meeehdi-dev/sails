// PURE species roll (no three, no DOM): conditions in, one species and a size out. Allocation-free after the first call.
import type { WeatherState } from '../sky/weather.ts';
import type { ThemeId } from '../world/themes.ts';
import type { WaterType } from './bite.ts';
import { SPECIES, type FishConditions, type Rarity, type Species } from './species.ts';

export interface RollContext {
  water: WaterType;
  /** Theme of the nearby city (null when none). */
  theme: ThemeId | null;
  hour: number;
  weather: WeatherState;
  moon: number;
  festival: boolean;
}
export interface Roll {
  species: Species;
  cm: number;
}

/** Relative weight of a species that matches. A conditional beats a common; a legend is about a one-in-a-hundred. */
export const RARITY_WEIGHT: Record<Rarity, number> = { common: 10, conditional: 6, legend: 0.9 };

export const moonIndex = (moon: number): number => Math.round((((moon % 1) + 1) % 1) * 8) % 8;

export function matches(w: FishConditions, c: RollContext): boolean {
  if (w.festival && !c.festival) return false;
  if (w.water && !w.water.includes(c.water)) return false;
  if (w.themes && (c.theme === null || !w.themes.includes(c.theme))) return false;
  if (w.hours) {
    const [a, b] = w.hours;
    if (!(a <= b ? c.hour >= a && c.hour < b : c.hour >= a || c.hour < b)) return false;
  }
  if (w.weather && !w.weather.includes(c.weather)) return false;
  if (w.moons && !w.moons.includes(moonIndex(c.moon))) return false;
  return true;
}

/** Total weight of everything that can bite right now, and of one species (0 when it cannot). */
export const weightOf = (s: Species, c: RollContext): number => (matches(s.when, c) ? RARITY_WEIGHT[s.rarity] : 0);
export function totalWeight(c: RollContext): number {
  let t = 0;
  for (const s of SPECIES) t += weightOf(s, c);
  return t;
}

/** Sizes lean small: u^1.7 puts most catches in the lower half of the range, with a real chance of a big one. */
export const sizeOf = (s: Species, u: number): number => {
  const [lo, hi] = s.cm;
  return Math.round(lo + (hi - lo) * Math.pow(u, 1.7));
};

const _out: Roll = { species: SPECIES[0]!, cm: 0 };
/** Pick a species by weight among those whose conditions hold. The returned object is reused: copy what you keep. */
export function rollSpecies(c: RollContext, rng: () => number): Roll {
  let r = rng() * totalWeight(c);
  let pick: Species = SPECIES[0]!;
  for (const s of SPECIES) {
    const w = weightOf(s, c);
    if (w <= 0) continue;
    pick = s;
    r -= w;
    if (r < 0) break;
  }
  _out.species = pick;
  _out.cm = sizeOf(pick, rng());
  return _out;
}
