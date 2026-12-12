// PURE bottle scheduling and placement: one bottle every 600-1200 s of sailing, 200-400 m from the boat, within ~70 degrees
// of its heading and clear of every island's shore.
import { islandsNear } from '../world/gen.ts';
import { SHORE } from '../world/shore.ts';

export const GAP_MIN = 600,
  GAP_MAX = 1200,
  DIST_MIN = 200,
  DIST_MAX = 400,
  CONE = (70 * Math.PI) / 180,
  /** Margin (m) kept beyond an island's shore ring. */
  CLEAR = 60,
  /** Below this speed (m/s) the boat counts as drifting, not sailing. */
  SAILING = 0.5,
  TRIES = 8;

export interface BottleTimer {
  /** Advances by dt s; returns true once when a bottle is due (and rolls the next gap). Only moving time counts. */
  step(dt: number, speed: number): boolean;
  /** Placement failed (land all around): try again in 30-60 s instead of waiting a whole gap. */
  retry(): void;
  /** Seconds left until the next bottle. */
  readonly left: number;
}

export function createBottleTimer(rng: () => number): BottleTimer {
  const gap = (): number => GAP_MIN + rng() * (GAP_MAX - GAP_MIN);
  let left = gap();
  return {
    step(dt, speed) {
      if (Math.abs(speed) < SAILING) return false;
      left -= dt;
      if (left > 0) return false;
      left = gap();
      return true;
    },
    retry() {
      left = 30 + rng() * 30;
    },
    get left() {
      return left;
    },
  };
}

export interface Spot {
  x: number;
  z: number;
}

/** True if (x, z) is at least CLEAR metres off every island's shore. */
export function clearOfIslands(x: number, z: number, seed: number): boolean {
  for (const i of islandsNear(x, z, CLEAR, seed, []))
    if (Math.hypot(i.x - x, i.z - z) < i.r * SHORE + CLEAR) return false;
  return true;
}

/** A spot 200-400 m away, within CONE of the heading `yaw` (forward is -Z rotated about Y), or null if every try hit land. */
export function placeBottle(rng: () => number, x: number, z: number, yaw: number, seed: number): Spot | null {
  for (let k = 0; k < TRIES; k++) {
    const a = yaw + (rng() * 2 - 1) * CONE,
      d = DIST_MIN + rng() * (DIST_MAX - DIST_MIN);
    const sx = x - Math.sin(a) * d,
      sz = z - Math.cos(a) * d;
    if (clearOfIslands(sx, sz, seed)) return { x: sx, z: sz };
  }
  return null;
}

/** Debug: a spot a few metres ahead and to the right (same clearance rule), so a screenshot sees it at once. */
export function nearbySpot(x: number, z: number, yaw: number, ahead = 22, right = Math.min(7, ahead * 0.25)): Spot {
  const fx = -Math.sin(yaw),
    fz = -Math.cos(yaw);
  return { x: x + fx * ahead - fz * right, z: z + fz * ahead + fx * right };
}
