// PURE nearest-island query over the live island set (world coordinates, allocation-free).
import { SHORE } from './shore.ts';
import type { NearestIsland } from './state.ts';

export interface IslandInfo {
  x: number;
  z: number;
  r: number;
  hasTrees: boolean;
  treesX: number;
  treesZ: number;
}

export const NEAREST_RANGE = 600;
let live: readonly IslandInfo[] = [];

/** islands.ts publishes its live set here. */
export function setLiveIslands(list: readonly IslandInfo[]): void {
  live = list;
}

/** The live set (do not mutate). */
export const liveIslands = (): readonly IslandInfo[] => live;

/** Nearest island to (x, z) within NEAREST_RANGE of its shoreline; false (out untouched) when none. */
export function nearestIsland(x: number, z: number, out: NearestIsland): boolean {
  let best: IslandInfo | null = null,
    bestD = NEAREST_RANGE,
    bestC = 0;
  for (let i = 0; i < live.length; i++) {
    const o = live[i]!;
    const c = Math.hypot(x - o.x, z - o.z);
    const sr = o.r * SHORE; // waterline radius
    const d = Math.max(0, c - sr);
    if (d < bestD || (best === null && d <= bestD)) {
      best = o;
      bestD = d;
      bestC = c;
    }
  }
  if (!best) return false;
  const k = bestC > 1e-6 ? (best.r * SHORE) / bestC : 0;
  out.dist = bestD;
  out.shoreX = bestC > 1e-6 ? best.x + (x - best.x) * k : best.x + best.r * SHORE;
  out.shoreZ = bestC > 1e-6 ? best.z + (z - best.z) * k : best.z;
  out.centerX = best.x;
  out.centerZ = best.z;
  out.radius = best.r * SHORE;
  out.hasTrees = best.hasTrees;
  out.treesX = best.treesX;
  out.treesZ = best.treesZ;
  return true;
}
