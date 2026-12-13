// The garden controller (no three): owns the saved state, turns sailing time into growth and tells the UI what changed.
// All time comes through `day()` so tests can drive it. Seeds come from cities (once per species), cuttings and flowering.
import { advance, canWater, harvest, localDay, plant, water, type Pot } from './growth.ts';
import { MAX_SEEDS, defaultGarden, loadGarden, saveGarden, type GardenState } from './store.ts';
import { speciesById, speciesForTheme, type Species } from './species.ts';
import type { ThemeId } from '../world/themes.ts';

export type WaterKind = 'hand' | 'rain';

export interface GardenOptions {
  /** False: nothing is written (debug sessions). */
  persist(): boolean;
  /** Local date index now. */
  day?(): number;
  storage?: Storage | null;
  /** Start from this state instead of the saved one (debug and tests). */
  initial?: GardenState;
}
export interface Garden {
  readonly state: GardenState;
  /** The pot on the sill. */
  readonly pot: Pot;
  /** Per frame: `sailing` = the boat is moving and no overlay is up. Time is summed and applied about once a second; saves every 10 s and on a stage change. */
  tick(dt: number, sailing: boolean): void;
  /** Hand water. False when empty or already watered today. */
  waterByHand(): boolean;
  /** Called per frame: it is raining on the open porthole. Waters at most once a date. */
  rain(raining: boolean): void;
  /** Plant a seed from the box into the empty pot. */
  sow(id: string): boolean;
  /** Gather the seeds of a plant gone to seed; returns how many (0 = nothing to gather). */
  gather(): number;
  /** Adds seeds (flowering, festivals, cuttings). */
  addSeed(id: string, n?: number): boolean;
  /** A city's seed, once per species. Returns the species when a seed was added. */
  cityGift(theme: ThemeId): Species | null;
  setOpen(open: boolean): void;
  /** Fires after any change; the second argument is set when a watering just happened. */
  onChange(cb: (watered: WaterKind | null) => void): void;
  flush(): void;
}

const SAVE_EVERY_S = 10;

export function createGarden(o: GardenOptions): Garden {
  const day = (): number => (o.day ? o.day() : localDay(Date.now(), new Date().getTimezoneOffset()));
  const state: GardenState = o.initial ?? loadGarden(o.storage);
  const subs: ((w: WaterKind | null) => void)[] = [];
  let dirty = false,
    since = 0,
    acc = 0,
    sailed = 0,
    today = day();
  const pot0 = (): Pot => state.pots[0]!;
  const set = (p: Pot): void => void (state.pots[0] = p);
  const fire = (w: WaterKind | null = null): void => {
    dirty = true;
    for (const cb of subs) cb(w);
  };
  const save = (): void => {
    if (dirty && o.persist()) saveGarden(state, o.storage);
    dirty = false;
    since = 0;
  };
  const notEmpty = (): boolean => pot0().species !== null;
  if (state.pots.length === 0) state.pots.push(...defaultGarden().pots);
  return {
    state,
    get pot() {
      return pot0();
    },
    tick(dt, sailing) {
      acc += dt;
      if (sailing) sailed += dt;
      if (acc < 1) return;
      const before = pot0(),
        next = advance(before, (today = day()), sailed);
      acc = sailed = 0;
      if (next !== before) {
        set(next);
        if (next.stage !== before.stage || next.species !== before.species) fire();
        else dirty = true;
      }
      since += 1;
      if (since >= SAVE_EVERY_S) save();
    },
    waterByHand() {
      const p = pot0(),
        d = (today = day());
      if (!canWater(p, d)) return false;
      set(water(p, d));
      fire('hand');
      save();
      return true;
    },
    rain(raining) {
      if (!raining || !state.open || !notEmpty()) return;
      const p = pot0();
      if (!canWater(p, today)) return;
      set(water(p, today));
      fire('rain');
    },
    sow(id) {
      const n = state.seeds[id] ?? 0;
      if (notEmpty() || n < 1 || !speciesById(id)) return false;
      if (n === 1) delete state.seeds[id];
      else state.seeds[id] = n - 1;
      set(plant(pot0(), id, (today = day())));
      fire();
      save();
      return true;
    },
    gather() {
      const h = harvest(pot0());
      if (!h) return 0;
      const id = pot0().species!;
      set(h.pot);
      state.seeds[id] = Math.min((state.seeds[id] ?? 0) + h.seeds, MAX_SEEDS);
      fire();
      save();
      return h.seeds;
    },
    addSeed(id, n = 1) {
      if (!speciesById(id) || n < 1) return false;
      state.seeds[id] = Math.min((state.seeds[id] ?? 0) + n, MAX_SEEDS);
      fire();
      save();
      return true;
    },
    cityGift(theme) {
      const s = speciesForTheme(theme);
      if (state.given.includes(s.id)) return null;
      state.given.push(s.id);
      this.addSeed(s.id);
      return s;
    },
    setOpen(open) {
      state.open = open;
      fire();
      save();
    },
    onChange(cb) {
      subs.push(cb);
    },
    flush: save,
  };
}
