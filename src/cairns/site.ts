// PURE cairn site: a spot on the beach beside a city's dock root, clear of the dock, buildings, palms, cliff and lighthouse.
// Cached per (seed, force); the lookup runs cityOf().
import { CAIRN_R } from './stack.ts';
import { cityOf } from '../world/city.ts';
import { DOCK_HALF_W, DOCK_LEN, decorate, inDock } from '../world/decor.ts';
import { LANDMARK_R, MOUND_FOOT } from '../world/city.ts';
import { islandById } from '../world/charting.ts';
import { lighthouseOf, LIGHTHOUSE_R } from '../world/lighthouse.ts';
import { groundY } from '../world/shore.ts';
import type { ThemeId } from '../world/themes.ts';

export interface CairnSite {
  x: number;
  /** Ground height at the pile's low edge: the base of the lowest stone. */
  y: number;
  z: number;
  /** Bearing (rad) from the cairn toward the sea. */
  seaward: number;
}

/** Keep-clear radius (m) around the site: the widest a pile ever gets (stack.ts caps its radius; bigger piles grow taller). */
export const CLEAR = CAIRN_R;
const MIN_GROUND = 0.12;

let cache = new Map<string, CairnSite | null>(),
  cacheSeed = NaN,
  cacheForce: ThemeId | null = null;

/** The cairn site of city `id`, or null when it has no room (or is not a city with a dock). */
export function cairnSite(id: string, seed: number, force: ThemeId | null): CairnSite | null {
  if (seed !== cacheSeed || force !== cacheForce) {
    cache = new Map();
    cacheSeed = seed;
    cacheForce = force;
  }
  let p = cache.get(id);
  if (p === undefined) {
    p = findSite(id, seed, force);
    if (cache.size > 64) cache.clear();
    cache.set(id, p);
  }
  return p;
}

function findSite(id: string, seed: number, force: ThemeId | null): CairnSite | null {
  const island = islandById(id, seed);
  if (!island?.city) return null;
  const decor = decorate(island, seed, force),
    dock = decor.dock,
    city = cityOf(island, seed, decor, force);
  if (!dock || !city) return null;
  const lh = lighthouseOf(island, seed, decor),
    sx = Math.sin(dock.yaw),
    sz = Math.cos(dock.yaw);
  // The lowest ground under the whole base (centre plus a ring at the pile's full reach), or null when any of it is wet.
  const baseY = (x: number, z: number): number | null => {
    let y = groundY(island.x, island.z, island.r, x, z);
    for (let k = 0; k < 12; k++) {
      const a = k * 0.5235987755982988;
      y = Math.min(
        y,
        groundY(island.x, island.z, island.r, x + Math.cos(a) * (CLEAR - 0.6), z + Math.sin(a) * (CLEAR - 0.6)),
      );
    }
    return y >= MIN_GROUND ? y : null;
  };
  const clear = (x: number, z: number): boolean =>
    baseY(x, z) !== null &&
    !inDock(dock, x, z, CLEAR + 1) &&
    Math.hypot(x - island.x, z - island.z) > MOUND_FOOT + CLEAR &&
    Math.hypot(x - city.landmark.x, z - city.landmark.z) > LANDMARK_R + CLEAR &&
    (!lh || Math.hypot(x - lh.x, z - lh.z) > LIGHTHOUSE_R + CLEAR + 1) &&
    !decor.palms.some((q) => Math.hypot(q.x - x, q.z - z) < CLEAR) &&
    !(decor.cliff && Math.hypot(decor.cliff.x - x, decor.cliff.z - z) < 9 * decor.cliff.scale + CLEAR) &&
    !city.buildings.some((b) => Math.hypot(b.x - x, b.z - z) < Math.hypot(b.w, b.d) / 2 + CLEAR);
  // inland from the dock's root, to one side of it: nearest first, the side facing the sea's open water first
  const rootX = dock.x - sx * (DOCK_LEN / 2),
    rootZ = dock.z - sz * (DOCK_LEN / 2);
  for (let along = 0; along <= 34; along++)
    for (const lat of [DOCK_HALF_W + CLEAR + 0.8, DOCK_HALF_W + CLEAR + 3, DOCK_HALF_W + CLEAR + 6])
      for (const side of [1, -1]) {
        const x = rootX - sx * along + sz * lat * side,
          z = rootZ - sz * along - sx * lat * side;
        if (!clear(x, z)) continue;
        const y = baseY(x, z)!;
        return { x, y: y - 0.04, z, seaward: Math.atan2(sx, sz) };
      }
  return null;
}
