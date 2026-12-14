// PURE procedural island generation (no three). The world is a function of (cell, seed) only.
import { cellRng, hash3, mulberry32 } from './rng.ts';
import { SHORE } from './shore.ts';
import { WORLD_SPAWN, type Point } from './state.ts';

export const CELL = 512;
/** Island centres stay this far from the cell edges (city islands: CITY_MARGIN). Plain islands have r <= 22 (dry land <= 2.58 r = 57 m), so 2 x 60 m never touches. */
export const EDGE_MARGIN = 60;
/** City centres (r up to 33, dry land <= 85 m) keep this far from the cell edges: 90 + 60 > 85 + 57 even against the widest plain neighbour. Main islands of non-city cells don't use it, so they are unchanged; satellites of a city cell are re-placed around the clamped centre. */
export const CITY_MARGIN = 90;
export const SPAWN_CLEAR = 120;
/** Waterline radius as a multiple of the gen radius `r` (nominal; the shoreline wobbles up to +-11%). Spacing and the spawn clearance use it. */
export const SAND = SHORE;
/** The shoreline wobbles by up to +-11% (shore.ts): clustered islands keep that much extra gap. */
const WOBBLE = 1.12;
const ISLAND_CHANCE = 0.4,
  CLUSTER_CHANCE = 0.15;
/** Main islands with a base r >= CITY_MIN_R become cities with this chance (own RNG stream), and grow by a per-city scale in [CITY_SCALE_MIN, CITY_SCALE_MAX]: hamlets to large towns. The max keeps the old widest city (r 33), so the spacing guarantees hold. */
const CITY_MIN_R = 14,
  CITY_CHANCE = 0.48,
  CITY_SCALE_MIN = 1.25,
  CITY_SCALE_MAX = 1.5,
  CITY_SALT = 0xc17e;

export interface IslandData {
  /** `${cx},${cz},${k}`: k is the index in the cell's list before the spawn filter (0 = main island). */
  id: string;
  /** A city island (main island, r x 1.5). The theme is picked in themes.ts. */
  city: boolean;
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
  // base radius is an integer; a city's is x1.5 (fractional is fine: geometry is built per island)
  const baseR = 8 + Math.floor(rng() * 15),
    hk = 0.6 + rng() * 0.25;
  let px = LO + rng() * (HI - LO),
    pz = LO + rng() * (HI - LO);
  const peak2 = rng() < 0.5,
    rock = rng() < 0.7,
    rockAng = rng() * Math.PI * 2;
  const cluster = rng() < CLUSTER_CHANCE,
    extra = 1 + Math.floor(rng() * 2);
  if (!has) return [];
  // separate stream (not `rng`): the draws above and below stay identical for non-city islands
  const cityRng = mulberry32(hash3(hash3(cx, cz, CITY_SALT), seed | 0, CITY_SALT));
  const city = baseR >= CITY_MIN_R && cityRng() < CITY_CHANCE;
  const scale = CITY_SCALE_MIN + cityRng() * (CITY_SCALE_MAX - CITY_SCALE_MIN);
  const r = city ? baseR * scale : baseR,
    h = Math.round(Math.max(5, r * hk));
  if (city) {
    px = Math.min(CELL - CITY_MARGIN, Math.max(CITY_MARGIN, px));
    pz = Math.min(CELL - CITY_MARGIN, Math.max(CITY_MARGIN, pz));
  }

  const ox = cx * CELL,
    oz = cz * CELL;
  const all: IslandData[] = [{ id: `${cx},${cz},0`, city, x: ox + px, z: oz + pz, r, h, peak2, rock, rockAng }];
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
          id: `${cx},${cz},${all.length}`,
          city: false,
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
