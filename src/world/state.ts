// PURE world state types shared by the sim, save and load code.
export interface Point {
  x: number;
  z: number;
}

/** The one shared sea. Permanent once the server ships: changing it breaks all server data. `?seed` is dev-only and never saved. */
export const WORLD_SEED = 0x5a115ea1;

/** Everything needed to restore a session: the world is a pure function of the seed; the hour comes from the world clock. */
export interface WorldSnapshot {
  seed: number;
  x: number;
  z: number;
  yaw: number;
}

export const WORLD_SPAWN: Point = { x: 0, z: 0 };

/** Result of nearestIsland (world coordinates); callers keep one and reuse it. */
export interface NearestIsland {
  /** Distance to the shoreline (centre distance minus the radius), >= 0. */
  dist: number;
  shoreX: number;
  shoreZ: number;
  centerX: number;
  centerZ: number;
  radius: number;
  hasTrees: boolean;
  /** Centroid of the palms (the centre when there are none). */
  treesX: number;
  treesZ: number;
}
