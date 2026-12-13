// PURE shore safety for swimming wildlife (no three): water depth from the nearest island's real shore profile (shore.ts), so
// animals can steer off, break off following or dive before they reach shallows or sand.
import { SHORE, groundY } from '../world/shore.ts';
import type { NearestIsland } from '../world/state.ts';

/** Never be closer than this (m of water) to the seabed: a hard limit (~1.17 R off the island). */
export const MIN_DEPTH = 5;
/** Start steering away below this depth (~1.3 R). */
export const SAFE_DEPTH = 9;
/** Big animals (whales) want this much water under them. */
export const DEEP_DEPTH = 13;

/** Water depth (m, <= 0 on land) at world (x, z) from the nearest island `n` (as nearestIsland filled it). Includes the shoreline wobble. */
export function seabedDepth(n: NearestIsland, x: number, z: number): number {
  const r = n.radius / SHORE; // gen radius
  return -groundY(n.centerX, n.centerZ, r, x, z);
}

/** Unit vector from the island centre to (x, z) written to `out` (any direction when on the centre). */
export function awayFrom(n: NearestIsland, x: number, z: number, out: { x: number; z: number }): void {
  const dx = x - n.centerX,
    dz = z - n.centerZ,
    l = Math.hypot(dx, dz);
  out.x = l > 1e-6 ? dx / l : 1;
  out.z = l > 1e-6 ? dz / l : 0;
}

/** What `Ctx.shore` hands out: the nearest island to a world point, or null when none is close (scratch, valid until the next call). */
export interface ShoreSource {
  shore(x: number, z: number): NearestIsland | null;
}
/** Result of `probe`: water depth (m, Infinity when no island is near) and the unit direction away from that island. */
export interface Probe {
  depth: number;
  ax: number;
  az: number;
}
export const newProbe = (): Probe => ({ depth: Infinity, ax: 0, az: 0 });
const _a = { x: 0, z: 0 };
/** Depth and away-direction at (x, z). Allocation-free. */
export function probe(src: ShoreSource, x: number, z: number, out: Probe): Probe {
  const n = src.shore(x, z);
  if (!n) {
    out.depth = Infinity;
    out.ax = out.az = 0;
    return out;
  }
  out.depth = seabedDepth(n, x, z);
  awayFrom(n, x, z, _a);
  out.ax = _a.x;
  out.az = _a.z;
  return out;
}
/** 1 in water deeper than `safe`, 0 at or below `min`, smooth between (an animal's scale / opacity near a shore). */
export function wet(depth: number, min: number, safe: number): number {
  const t = Math.min(1, Math.max(0, (depth - min) / (safe - min)));
  return t * t * (3 - 2 * t);
}

const _p = newProbe();
/** Can a swimmer be at (x, z)? True in open sea (no island near) or where the water is at least `min` m deep. */
export const swimmable = (src: ShoreSource, x: number, z: number, min = SAFE_DEPTH): boolean =>
  probe(src, x, z, _p).depth >= min;
/**
 * Bends a desired velocity (dx, dz) away from the shore: below `safe` m of water the inward part is cancelled and an outward push
 * (up to `push` m/s at `min`) is added. Writes `out`; allocation-free.
 */
export function steerOff(
  depth: number,
  ax: number,
  az: number,
  dx: number,
  dz: number,
  min: number,
  safe: number,
  push: number,
  out: { x: number; z: number },
): void {
  const w = 1 - wet(depth, min, safe),
    inward = Math.min(0, dx * ax + dz * az);
  out.x = dx - inward * ax * w + ax * push * w;
  out.z = dz - inward * az * w + az * push * w;
}
