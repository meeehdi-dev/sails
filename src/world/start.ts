// PURE random start: a point near the spawn in open water, so every new player starts somewhere different but close to the others.
import { SPAWN_CLEAR, islandsNear, type IslandData } from './gen.ts';
import { secretsNear, secretSolids } from './secrets.ts';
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
    // not inside a hidden spot's solids either (a wreck or arch is open water, so islands alone don't catch it)
    if (
      secretsNear(x, z, SPAWN_CLEAR + 40, seed, []).some((q) =>
        secretSolids(q).some((c) => Math.hypot(c.x - x, c.z - z) < c.r + SPAWN_CLEAR / 2),
      )
    )
      continue;
    return { x, z };
  }
  return { x: WORLD_SPAWN.x, z: WORLD_SPAWN.z };
}
