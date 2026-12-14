// PURE dock lookup for a city id: where a boat counts as "at the dock". Cached per (seed, id): the lookup runs decorate().
import { DOCK_LEN, decorate, type Dock } from './decor.ts';
import { islandById } from './charting.ts';
import type { Point } from './state.ts';
import type { ThemeId } from './themes.ts';

/** Within this distance (m) of the dock tip the dock prompt can show. */
export const DOCK_RANGE = 18;
/** Slowest-enough speed (m/s) to tie up. */
export const DOCK_SPEED = 2.5;

/** Height (m, above calm water) of the dock's deck: the GLB's deck top (~1.88 m) sunk by islands.ts DOCK_Y (-1.53). */
export const DOCK_DECK_Y = 0.35;

/** id -> dock, valid for one (seed, force) pair; the whole map resets when either changes, so lookups build no strings. */
let cache = new Map<string, DockInfo | null>(),
  cacheSeed = NaN,
  cacheForce: ThemeId | null = null;
interface DockInfo {
  dock: Dock;
  tip: Point;
}

function info(id: string, seed: number, force: ThemeId | null): DockInfo | null {
  if (seed !== cacheSeed || force !== cacheForce) {
    cache = new Map();
    cacheSeed = seed;
    cacheForce = force;
  }
  let p = cache.get(id);
  if (p === undefined) {
    const i = islandById(id, seed),
      d = i?.city ? decorate(i, seed, force).dock : null;
    p = d && { dock: d, tip: { x: d.x + Math.sin(d.yaw) * DOCK_LEN * 0.5, z: d.z + Math.cos(d.yaw) * DOCK_LEN * 0.5 } };
    if (cache.size > 64) cache.clear();
    cache.set(id, p);
  }
  return p;
}

/** The seaward end of the city's dock, or null when the id is not a city with a dock. */
export const dockTip = (id: string, seed: number, force: ThemeId | null): Point | null =>
  info(id, seed, force)?.tip ?? null;
/** The city's dock (centre, yaw), or null. Cached: no allocation per call. */
export const dockOf = (id: string, seed: number, force: ThemeId | null): Dock | null =>
  info(id, seed, force)?.dock ?? null;
