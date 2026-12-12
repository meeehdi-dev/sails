// PURE dock lookup for a city id: where a boat counts as "at the dock". Cached per (seed, id): the lookup runs decorate().
import { DOCK_LEN, decorate } from '../world/decor.ts';
import { islandById } from '../world/charting.ts';
import type { Point } from '../world/state.ts';
import type { ThemeId } from '../world/themes.ts';

/** Within this distance (m) of the dock tip the dock prompt can show. */
export const DOCK_RANGE = 18;
/** A dock visit ends beyond this distance (m); the next entry is a new arrival. */
export const DOCK_LEAVE = 45;
/** Slowest-enough speed (m/s) to tie up. */
export const DOCK_SPEED = 2.5;

/** id -> tip, valid for one (seed, force) pair; the whole map resets when either changes, so lookups build no strings. */
let cache = new Map<string, Point | null>(),
  cacheSeed = NaN,
  cacheForce: ThemeId | null = null;

/** The seaward end of the city's dock, or null when the id is not a city with a dock. */
export function dockTip(id: string, seed: number, force: ThemeId | null): Point | null {
  if (seed !== cacheSeed || force !== cacheForce) {
    cache = new Map();
    cacheSeed = seed;
    cacheForce = force;
  }
  let p = cache.get(id);
  if (p === undefined) {
    const i = islandById(id, seed),
      d = i?.city ? decorate(i, seed, force).dock : null;
    p = d ? { x: d.x + Math.sin(d.yaw) * DOCK_LEN * 0.5, z: d.z + Math.cos(d.yaw) * DOCK_LEN * 0.5 } : null;
    if (cache.size > 64) cache.clear();
    cache.set(id, p);
  }
  return p;
}
