// PURE procedural island generation (no three). The world is a function of (cell, seed) only.
import { cellRng } from './rng.ts';
import { SHORE } from './shore.ts';
import { WORLD_SPAWN, type Point } from './state.ts';

export const CELL = 512;
/** Island centres stay this far from the cell edges: 2 x 60 = 120 m between islands of different cells (dry land is <= 2.55 r x 22 each, so it never touches). */
export const EDGE_MARGIN = 60;
export const SPAWN_CLEAR = 120;
/** Waterline radius as a multiple of the gen radius `r` (nominal; the shoreline wobbles up to +-11%). Spacing and the spawn clearance use it. */
export const SAND = SHORE;
/** The shoreline wobbles by up to +-11% (shore.ts): clustered islands keep that much extra gap. */
const WOBBLE = 1.12;
const ISLAND_CHANCE = 0.4,
  CLUSTER_CHANCE = 0.15;

export interface IslandData {
  x: number;
  z: number;
  r: number;
  h: number;
  /** Second, smaller peak. */
  peak2: boolean;
  /** Boulder at the shore, at angle rockAng. */
  rock: boolean;
  rockAng: number;
}

const LO = EDGE_MARGIN,
  HI = CELL - EDGE_MARGIN;

export function islandsInCell(cx: number, cz: number, seed: number, spawn: Point = WORLD_SPAWN): IslandData[] {
  const rng = cellRng(cx, cz, seed);
  // fixed draw order, so a later filter (spawn) never changes the other islands
  const has = rng() < ISLAND_CHANCE;
  // integer radius/height: the renderer caches one geometry per (r, h) variant
  const r = 8 + Math.floor(rng() * 15),
    h = Math.round(Math.max(5, r * (0.6 + rng() * 0.25)));
  const px = LO + rng() * (HI - LO),
    pz = LO + rng() * (HI - LO);
  const peak2 = rng() < 0.5,
    rock = rng() < 0.7,
    rockAng = rng() * Math.PI * 2;
  const cluster = rng() < CLUSTER_CHANCE,
    extra = 1 + Math.floor(rng() * 2);
  if (!has) return [];

  const ox = cx * CELL,
    oz = cz * CELL;
  const all: IslandData[] = [{ x: ox + px, z: oz + pz, r, h, peak2, rock, rockAng }];
  if (cluster) {
    for (let n = 0; n < extra; n++) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const a = rng() * Math.PI * 2,
          r2 = 5 + Math.floor(rng() * 6);
        const d = WOBBLE * SAND * (r + r2) + 10 + rng() * 50;
        const x = px + Math.cos(a) * d,
          z = pz + Math.sin(a) * d;
        if (x < LO || x > HI || z < LO || z > HI) continue;
        if (all.some((o) => Math.hypot(ox + x - o.x, oz + z - o.z) < WOBBLE * SAND * (o.r + r2) + 8)) continue;
        all.push({
          x: ox + x,
          z: oz + z,
          r: r2,
          h: Math.round(Math.max(4, r2 * 0.75)),
          peak2: false,
          rock: rng() < 0.5,
          rockAng: rng() * Math.PI * 2,
        });
        break;
      }
    }
  }
  return all.filter((i) => Math.hypot(i.x - spawn.x, i.z - spawn.z) - SAND * i.r >= SPAWN_CLEAR);
}

/** Fill `out` (cleared first) with islands whose sand ring is within `radius` of (x, z). */
export function islandsNear(
  x: number,
  z: number,
  radius: number,
  seed: number,
  out: IslandData[],
  spawn: Point = WORLD_SPAWN,
): IslandData[] {
  out.length = 0;
  const x0 = Math.floor((x - radius) / CELL),
    x1 = Math.floor((x + radius) / CELL);
  const z0 = Math.floor((z - radius) / CELL),
    z1 = Math.floor((z + radius) / CELL);
  for (let cz = z0; cz <= z1; cz++)
    for (let cx = x0; cx <= x1; cx++) {
      for (const i of islandsInCell(cx, cz, seed, spawn))
        if (Math.hypot(i.x - x, i.z - z) <= radius + SAND * i.r) out.push(i);
    }
  return out;
}
