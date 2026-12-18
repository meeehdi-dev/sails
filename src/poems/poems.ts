/**
 * Poems glue: caches `poemOf` per city, rebuilds the tracker from the player's visit rows, runs it each frame, records
 * progress as 'poem' visit rows and announces it. Also the read API the map (legs, areas, finales) and the cabin (found) use.
 *
 *   const poems = createPoems({ seed, enabled, record, announce });
 *   poems.sync(rows)          // after the record loads (or is cleared): heard poems + progress, pending rows included
 *   poems.listen(cityId)      // F at a dock: hears (records `<city>:h` once); false when the city has no poem
 *   poems.tick(x, z, cityEvent)   // once per frame after the sim; cityEvent is the discovery event or null
 *   poems.legs() / areas() / finales() / found()   // read API, arrays are rebuilt only when `version` changes
 */
import { hash3, seedFromString } from '../world/rng.ts';
import { THEMES, type ThemeId } from '../world/themes.ts';
import type { VisitRow } from '../shared/discoveries.ts';
import type { PoemEntry } from '../ui/poembook.ts';
import { createPoemTracker, poemOf, type Poem } from './poem.ts';
import { poemKey, parsePoemKey, progressOf } from './keys.ts';
import { closerOf, finaleOf, openerOf, verseOf } from './verse.ts';
import { CABLE } from '../ui/mapview.ts';
import { areaPath, legPath } from './path.ts';

/** A solved leg: from the previous target (the city for step 0) to this step's target. */
export interface PoemLeg {
  cityId: string;
  theme: ThemeId;
  /** Wandering path points, interleaved x,z (from `legPath`). */
  pts: Float32Array;
}
/** The hidden search zone of a current step: about half a mile around its target, off-centre. Never drawn; it only decides when `inner` shows. */
export interface PoemArea {
  cityId: string;
  theme: ThemeId;
  /** Closed loop points, interleaved x,z (from `areaPath`); the invisible trigger zone. */
  pts: Float32Array;
  /** 2-cable loop near the target, the only loop drawn, shown only while the boat is inside `pts`. */
  inner: Float32Array;
}
/** The revealed finale: every step solved, not yet found. */
export interface PoemFinale {
  cityId: string;
  theme: ThemeId;
  x: number;
  z: number;
  rad: number;
}
export interface FoundPoem {
  cityId: string;
  theme: ThemeId;
  /** Where the lantern sank (the finale). */
  x: number;
  z: number;
}

export interface PoemsDeps {
  seed(): number;
  /** True once the player's record is loaded and posting works: nothing is tracked or offered before. */
  enabled(): boolean;
  /** Posts one 'poem' visit row. */
  record(key: string): void;
  announce(kicker: string | null, name: string, sub?: string): void;
}
export interface Poems {
  /** Bumps whenever legs / areas / finales / found / entries change. */
  readonly version: number;
  /** Does this city tell a poem (and can it be listened to now)? */
  has(cityId: string): boolean;
  /** Hears the city's poem (records it the first time). Returns its page in `entries()`, or -1. */
  listen(cityId: string): number;
  sync(rows: readonly VisitRow[]): void;
  tick(x: number, z: number, cityEvent: { kind: string; id: string } | null): void;
  legs(): readonly PoemLeg[];
  areas(): readonly PoemArea[];
  finales(): readonly PoemFinale[];
  found(): readonly FoundPoem[];
  /** One book page per heard poem, in the order heard. */
  entries(): PoemEntry[];
  /** Debug (?debug&poems): hears this city's poem with `solved` steps done. */
  demo(cityId: string, solved: number): void;
}

export function createPoems(d: PoemsDeps): Poems {
  const tracker = createPoemTracker();
  const cache = new Map<string, Poem | null>();
  let cacheSeed = NaN;
  let order: string[] = [];
  const foundAt = new Map<string, number>(); // when each found poem was found (ms), for the shelf order
  let version = 0,
    builtAt = -1;
  let legsC: PoemLeg[] = [],
    finalesC: PoemFinale[] = [],
    foundC: FoundPoem[] = [];
  let areasC: PoemArea[] = [];

  function poemFor(cityId: string): Poem | null {
    const seed = d.seed();
    if (seed !== cacheSeed) {
      cache.clear();
      cacheSeed = seed;
    }
    let f = cache.get(cityId);
    if (f === undefined) {
      f = poemOf(cityId, seed, null); // never the debug theme override: the server builds poems with null
      cache.set(cityId, f);
    }
    return f;
  }
  function rebuild(): void {
    builtAt = version;
    legsC = [];
    finalesC = [];
    areasC = [];
    foundC = [];
    for (const id of order) {
      const s = tracker.stateOf(id);
      if (!s) continue;
      const f = s.poem,
        theme = f.city.theme;
      for (let i = 0; i < s.solved; i++) {
        const a = i === 0 ? f.city : f.steps[i - 1]!,
          b = f.steps[i]!;
        const pts = legPath(a.x, a.z, b.x, b.z, hash3(seedFromString(id), i, 0x7a11));
        legsC.push({ cityId: id, theme, pts });
      }
      if (s.solved < f.steps.length) {
        const st = f.steps[s.solved]!;
        areasC.push({
          cityId: id,
          theme,
          pts: areaPath(st.x, st.z, st.rad, hash3(seedFromString(id), s.solved, 0xa7ea)),
          inner: areaPath(st.x, st.z, st.rad, hash3(seedFromString(id), s.solved, 0x1ee7), 2 * CABLE),
        });
      }
      if (s.found) {
        const last = f.steps[f.steps.length - 1]!,
          n = f.steps.length;
        legsC.push({
          cityId: id,
          theme,
          pts: legPath(last.x, last.z, f.finale.x, f.finale.z, hash3(seedFromString(id), n, 0x7a11)),
        });
        foundC.push({ cityId: id, theme, x: f.finale.x, z: f.finale.z });
      } else if (s.solved === f.steps.length) finalesC.push({ cityId: id, theme, ...f.finale });
    }
    foundC.sort((a, b) => (foundAt.get(a.cityId) ?? 0) - (foundAt.get(b.cityId) ?? 0)); // found order, oldest first
  }
  const touch = (): void => {
    version++;
  };
  function track(cityId: string, solved: number, found: boolean): boolean {
    const f = poemFor(cityId);
    if (!f) return false;
    tracker.setProgress(f, solved, found);
    if (!order.includes(cityId)) order.push(cityId);
    return true;
  }

  return {
    get version() {
      return version;
    },
    has: (id) => d.enabled() && poemFor(id) !== null,
    listen(id) {
      const f = poemFor(id);
      if (!f || !d.enabled()) return -1;
      if (!tracker.stateOf(id)) {
        track(id, 0, false);
        d.record(poemKey(id, 'h'));
        touch();
      }
      return order.indexOf(id);
    },
    sync(rows) {
      tracker.reset();
      order = [];
      foundAt.clear();
      const now = Date.now();
      for (const r of rows) {
        const k = r.kind === 'poem' ? parsePoemKey(r.key) : null;
        if (k?.part === 'f') foundAt.set(k.cityId, r.at || now); // at 0: posted but unconfirmed, so this session
      }
      const ids = new Set<string>();
      for (const r of rows) {
        const k = r.kind === 'poem' ? parsePoemKey(r.key) : null;
        if (k) ids.add(k.cityId);
      }
      for (const id of ids) {
        const p = progressOf(rows, id);
        if (p.heard) track(id, p.solved, p.found);
      }
      touch();
    },
    tick(x, z, cityEvent) {
      if (!d.enabled()) return;
      const ev = tracker.update(x, z, cityEvent);
      if (!ev) return;
      touch();
      const s = tracker.stateOf(ev.cityId)!,
        f = s.poem;
      if (ev.kind === 'found') {
        foundAt.set(ev.cityId, Date.now());
        d.record(poemKey(ev.cityId, 'f'));
        d.announce(`Poem of ${f.city.name}`, 'The lantern sinks', closerOf(f));
      } else {
        d.record(poemKey(ev.cityId, ev.index));
        const left = f.steps.length - s.solved;
        d.announce(
          `Poem of ${f.city.name}`,
          `Step ${s.solved} of ${f.steps.length}`,
          left > 0 ? verseOf(f, s.solved) : finaleOf(f),
        );
      }
    },
    legs() {
      if (builtAt !== version) rebuild();
      return legsC;
    },
    areas() {
      if (builtAt !== version) rebuild();
      return areasC;
    },
    finales() {
      if (builtAt !== version) rebuild();
      return finalesC;
    },
    found() {
      if (builtAt !== version) rebuild();
      return foundC;
    },
    entries() {
      const out: PoemEntry[] = [];
      for (const id of order) {
        const s = tracker.stateOf(id);
        if (!s) continue;
        const f = s.poem,
          n = f.steps.length,
          cur = s.solved < n;
        out.push({
          cityId: id,
          name: f.city.name,
          theme: f.city.theme,
          label: THEMES[f.city.theme].label,
          opener: openerOf(f),
          verses: Array.from({ length: s.solved }, (_, i) => verseOf(f, i)),
          current: cur ? verseOf(f, s.solved) : s.found ? null : finaleOf(f),
          total: n,
          closer: s.found ? closerOf(f) : null,
          found: s.found,
        });
      }
      return out;
    },
    demo(id, solved) {
      if (!track(id, solved, solved >= 9)) return;
      touch();
    },
  };
}
