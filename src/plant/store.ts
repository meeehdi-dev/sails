// The garden, kept globally: pots, seed inventory, which city seeds were already handed out, and the porthole state.
// Sanitized, capped, never throws.
import { readGlobal, writeGlobal } from '../store.ts';
import { LAST_STAGE, MAX_WATER, emptyPot, plant, type Pot } from './growth.ts';
import { SPECIES, STARTER, speciesById } from './species.ts';

export const PLANT_KEY = 'sails:plant';
/** Pots you can own. */
// shortcut: one pot, more are earned later; raise this and show pots[1..] on the sill when that lands.
export const MAX_POTS = 1;
export const MAX_SEEDS = 99;

export interface GardenState {
  pots: Pot[];
  /** Seeds in the box, by species id. */
  seeds: Record<string, number>;
  /** Species whose city seed was already given (one per species). */
  given: string[];
  /** The porthole stands open (rain waters the plant). */
  open: boolean;
}

export const defaultGarden = (): GardenState => ({
  pots: [plant(emptyPot(), STARTER, 0)],
  seeds: {},
  given: [],
  open: false,
});

const int = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};

function sanitizePot(raw: unknown): Pot {
  const o = obj(raw);
  const sp = typeof o.species === 'string' ? speciesById(o.species) : null;
  if (!sp) return emptyPot();
  return {
    species: sp.id,
    stage: int(o.stage, 0, LAST_STAGE) ?? 0,
    day: int(o.day, 0, 10_000_000) ?? 0,
    sec: typeof o.sec === 'number' && Number.isFinite(o.sec) ? Math.min(Math.max(o.sec, 0), 86_400) : 0,
    grown: o.grown === true,
    watered: o.watered === true,
    water: int(o.water, 0, MAX_WATER) ?? 0,
  };
}

export function sanitizeGarden(raw: unknown): GardenState {
  const o = obj(raw);
  if (!Array.isArray(o.pots) || o.pots.length === 0) return defaultGarden();
  const seeds: Record<string, number> = {};
  const rs = obj(o.seeds);
  for (const s of SPECIES) {
    const n = int(rs[s.id], 1, MAX_SEEDS);
    if (n !== null) seeds[s.id] = n;
  }
  const given = Array.isArray(o.given)
    ? SPECIES.filter((s) => (o.given as unknown[]).includes(s.id)).map((s) => s.id)
    : [];
  return { pots: (o.pots as unknown[]).slice(0, MAX_POTS).map(sanitizePot), seeds, given, open: o.open === true };
}

export const loadGarden = (storage?: Storage | null): GardenState => readGlobal(PLANT_KEY, sanitizeGarden, storage);
export const saveGarden = (g: GardenState, storage?: Storage | null): boolean =>
  writeGlobal(PLANT_KEY, sanitizeGarden(g), storage);
