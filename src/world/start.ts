// PURE random start: a point near the spawn in open water, so every new player starts somewhere different.
import { SPAWN_CLEAR, islandsNear, type IslandData } from './gen.ts';
import { WORLD_SPAWN, WORLD_SEED, type Point } from './state.ts';

export const START_RANGE = 8000;
const scratch: IslandData[] = [];

/** `rng` gives floats in [0, 1). Falls back to the spawn (always clear) if no open water turns up. */
export function randomStart(rng: () => number, seed: number = WORLD_SEED): Point {
  for (let i = 0; i < 40; i++) {
    const a = rng() * Math.PI * 2,
      d = Math.sqrt(rng()) * START_RANGE;
    const x = WORLD_SPAWN.x + Math.cos(a) * d,
      z = WORLD_SPAWN.z + Math.sin(a) * d;
    if (islandsNear(x, z, SPAWN_CLEAR, seed, scratch).length === 0) return { x, z };
  }
  return { x: WORLD_SPAWN.x, z: WORLD_SPAWN.z };
}
