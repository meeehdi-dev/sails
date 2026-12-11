// PURE world state types shared by the sim, save and load code.
export interface Point { x: number; z: number }

/** Everything needed to restore a session: the world is a pure function of the seed. */
export interface WorldSnapshot { seed: number; x: number; z: number; yaw: number; hour: number }

export interface WorldState {
  seed: number;
  /** Fixed per world (not the boat start), so a seed always yields the same islands. */
  spawn: Point;
}

export const WORLD_SPAWN: Point = { x: 0, z: 0 };
