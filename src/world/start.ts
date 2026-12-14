// PURE random start: a point near the spawn in open water, so every new player starts somewhere different but close to the others.
import { CELL, SPAWN_CLEAR, islandsInCell, islandsNear, type Form, type IslandData } from './gen.ts';
import { WORLD_SPAWN, WORLD_SEED, type Point } from './state.ts';

/** New players start within ~1.5 km of the shared spawn, so they meet; still random, always in open water. */
export const START_RANGE = 1500;
const scratch: IslandData[] = [];

/** `rng` gives floats in [0, 1). Falls back to the spawn (always clear) if no open water turns up. */
export function randomStart(rng: () => number, seed: number = WORLD_SEED): Point {
  for (let i = 0; i < 40; i++) {
    const a = rng() * Math.PI * 2,
      d = Math.sqrt(rng()) * START_RANGE;
    const x = WORLD_SPAWN.x + Math.cos(a) * d,
      z = WORLD_SPAWN.z + Math.sin(a) * d;
    if (islandsNear(x, z, SPAWN_CLEAR, seed, scratch).length > 0) continue;
    return { x, z };
  }
  return { x: WORLD_SPAWN.x, z: WORLD_SPAWN.z };
}

/** Debug: open water ~40 m off the nearest formation of `form` (searching cells outward from `from`), facing its centre. Null if none within 12 cells. */
export function startBeside(form: Form, from: Point, seed: number = WORLD_SEED): (Point & { yaw: number }) | null {
  const c0x = Math.floor(from.x / CELL),
    c0z = Math.floor(from.z / CELL);
  let best: IslandData[] | null = null,
    bestD = Infinity;
  for (let dz = -12; dz <= 12; dz++)
    for (let dx = -12; dx <= 12; dx++) {
      const all = islandsInCell(c0x + dx, c0z + dz, seed);
      const g = all.filter((i) => i.form === form && i.id.endsWith(',0'));
      const main = g[0];
      if (!main) continue;
      const d = Math.hypot(main.x - from.x, main.z - from.z);
      if (d < bestD) {
        best = g;
        bestD = d;
      }
    }
  if (!best) return null;
  const cx = best.reduce((a, i) => a + i.x, 0) / best.length,
    cz = best.reduce((a, i) => a + i.z, 0) / best.length;
  for (let dist = 60; dist < 400; dist += 10)
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + Math.PI / 2; // south first
      const x = cx + Math.cos(a) * dist,
        z = cz + Math.sin(a) * dist;
      if (islandsNear(x, z, 40, seed, scratch).length === 0) return { x, z, yaw: Math.atan2(x - cx, z - cz) };
    }
  return null;
}
