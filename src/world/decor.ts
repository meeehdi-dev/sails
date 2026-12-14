// PURE island decoration (no three): palms, rocks, cliff and dock as a function of (island, seed).
// Uses its own RNG stream so gen.ts draws (and therefore saved worlds) never change.
import type { IslandData } from './gen.ts';
import { GRASS, SHORE, groundY, shoreScale } from './shore.ts';
import { hash3, mulberry32 } from './rng.ts';
import { onLand, siblingsOf } from './lobes.ts';
import { themeOf, type ThemeId } from './themes.ts';

export interface Prop {
  x: number;
  z: number;
  yaw: number;
  scale: number;
  variant: number;
}
/** A rock; y is the base height above the water (negative = partly submerged). */
export interface Rock extends Prop {
  y: number;
}
export interface Dock {
  x: number;
  z: number;
  yaw: number;
}
export interface Decor {
  hasTrees: boolean;
  palms: Prop[];
  rocks: Rock[];
  cliff: Prop | null;
  dock: Dock | null;
}

/** Island shape (see shore.ts / islands.ts): sand profile with a plateau at y = SAND_TOP, grass cone radius GRASS * r. */
export { GRASS };
/** Palm distance range (x r): from the foot of the hill to the upper dry beach. */
export const PALM_MIN_D = SHORE * 0.5,
  PALM_MAX_D = SHORE * 0.88,
  PALM_SPACING = 3;
/** The dock model is 10 m long (local z) and 4.25 m wide; extra margin keeps props off it. */
/** Height of the cliff model (m). */
export const CLIFF_H = 15;
export const DOCK_LEN = 10,
  DOCK_HALF_W = 2.2;
/** Collision bumps along the dock's axis (m from its centre, toward the tip) and their radius: a row of circles that hugs the planks (the GLB is ±2.12 m wide), so a hull circle touching one rides alongside the deck. */
export const DOCK_BUMP_AT = [-4.5, -2.7, -0.9, 0.9, 2.7, 4.5] as const,
  DOCK_BUMP_R = 2.15;
const SALT = 0xdec0;

/** Is (x, z) inside the dock footprint (grown by `pad`)? */
export function inDock(d: Dock | null, x: number, z: number, pad = 0): boolean {
  if (!d) return false;
  const dx = x - d.x,
    dz = z - d.z,
    s = Math.sin(d.yaw),
    c = Math.cos(d.yaw);
  const along = dx * s + dz * c,
    across = dx * c - dz * s;
  return Math.abs(along) <= DOCK_LEN / 2 + pad && Math.abs(across) <= DOCK_HALF_W + pad;
}

const decorRng = (x: number, z: number, seed: number): (() => number) =>
  mulberry32(hash3(hash3(Math.round(x * 4), Math.round(z * 4), SALT), seed | 0, SALT));
/** Cliff and dock bearings: draws 2 and 3 of the decor stream (draw 1 is hasTrees). Shared so gen.ts can replay them. */
function bearings(rng: () => number): { cliffA: number; dockA: number } {
  const cliffA = rng() * Math.PI * 2;
  return { cliffA, dockA: cliffA + Math.PI * (0.5 + rng()) };
}
/** Bearing (rad, unwrapped) from an island centre toward its dock; the same value `decorate` uses. */
export function dockBearing(x: number, z: number, seed: number): number {
  const rng = decorRng(x, z, seed);
  rng();
  return bearings(rng).dockA;
}

export function decorate(island: IslandData, seed: number, force: ThemeId | null = null): Decor {
  const { x: cx, z: cz, r } = island;
  const rng = decorRng(cx, cz, seed);
  const rr = (a: number, b: number): number => a + rng() * (b - a);
  const at = (d: number, a: number): { x: number; z: number } => ({ x: cx + Math.cos(a) * d, z: cz + Math.sin(a) * d });

  const big = r >= 10;
  // city islands always get a dock; themes without palms drop them (the draw still happens: same order)
  const hasTrees = rng() < (big ? 0.55 : 0.25) && !(island.city && !themeOf(island, seed, force).palms);
  const { cliffA, dockA } = bearings(rng);
  const hasCliff = r >= 16 && rng() < 0.3;
  const hasDock = r >= 12 && (rng() < 0.12 || island.city);

  let cliff: Prop | null = null;
  if (hasCliff) {
    // beside the peak on the shore side (on the sand/grass edge), 0.5-0.9 of the island's height
    const p = at(r * SHORE * 0.42, cliffA);
    cliff = {
      ...p,
      yaw: Math.atan2(Math.cos(cliffA), Math.sin(cliffA)),
      scale: (rr(0.5, 0.9) * island.h) / CLIFF_H,
      variant: 0,
    };
  }
  let dock: Dock | null = null;
  if (hasDock) {
    const p = at(r * SHORE * shoreScale(cx, cz, dockA) - 1 + DOCK_LEN / 2, dockA);
    dock = { ...p, yaw: Math.atan2(Math.cos(dockA), Math.sin(dockA)) };
  }

  const palms: Prop[] = [];
  if (hasTrees) {
    const want = big
      ? Math.min(12, Math.max(4, Math.round(4 + ((r - 10) / 12) * 8 + rr(-1, 1))))
      : 1 + Math.floor(rng() * 2);
    for (let n = 0, tries = 0; n < want && tries < 60; tries++) {
      const p = at(r * rr(PALM_MIN_D, PALM_MAX_D), rr(0, Math.PI * 2));
      if (inDock(dock, p.x, p.z, 3)) continue;
      if (cliff && Math.hypot(p.x - cliff.x, p.z - cliff.z) < 9 * cliff.scale) continue;
      if (palms.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < PALM_SPACING)) continue;
      palms.push({ ...p, yaw: rr(0, Math.PI * 2), scale: rr(0.7, 1.2), variant: rng() < 0.5 ? 0 : 1 });
      n++;
    }
  }

  const rocks: Rock[] = [];
  const sibs = siblingsOf(island, seed); // a rock must not sit on a sister lobe's land
  const nRocks = 1 + Math.floor(rng() * 3);
  for (let n = 0, tries = 0; n < nRocks && tries < 20; tries++) {
    const a = tries === 0 && island.rock ? island.rockAng : rr(0, Math.PI * 2);
    const d = rr(0.97, 1.06); // x the waterline radius: on the swash strip, half in the water
    const p = at(r * SHORE * shoreScale(cx, cz, a) * d, a);
    if (inDock(dock, p.x, p.z, 2.5) || onLand(sibs, p.x, p.z)) continue;
    const y = groundY(cx, cz, r, p.x, p.z);
    rocks.push({ ...p, y: y - rr(0, 0.6), yaw: rr(0, Math.PI * 2), scale: rr(0.6, 1.3), variant: rng() < 0.5 ? 0 : 1 });
    n++;
  }
  return { hasTrees, palms, rocks, cliff, dock };
}
