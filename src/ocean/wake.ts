// PURE wake trail: a ring buffer of points dropped at the bow + packing into the uWake uniform.
// The shader draws the trail as a polyline that widens with age, so the foam starts at the stem and spreads into a V.
import { MAX_SPEED } from '../boat/physics.ts';

export const WAKE_N = 32;
/** Ring slots; the last uniform slot is the live bow point, so the trail always reaches the stem. */
const RING = WAKE_N - 1;
export const WAKE_LIFE = 8;
/** Start of the trail ahead of the boat centre (m): a little aft of the stem, so the round tip stays under the hull. */
const BOW = 1.4;

export interface Wake {
  x: Float64Array;
  z: Float64Array;
  t: Float64Array;
  s: Float64Array;
  head: number;
  lastX: number;
  lastZ: number;
  /** Live bow point (updated on every push call) and its speed / MAX_SPEED. */
  bowX: number;
  bowZ: number;
  bowS: number;
}

export function createWake(): Wake {
  return {
    x: new Float64Array(RING),
    z: new Float64Array(RING),
    t: new Float64Array(RING).fill(-1e9),
    s: new Float64Array(RING),
    head: 0,
    lastX: 0,
    lastZ: 0,
    bowX: 0,
    bowZ: 0,
    bowS: 0,
  };
}

/** Track the bow; drop a trail point there when the boat has moved far enough since the last one. */
export function pushWake(w: Wake, bx: number, bz: number, yaw: number, speed: number, t: number): void {
  const ex = bx - Math.sin(yaw) * BOW,
    ez = bz - Math.cos(yaw) * BOW,
    s = Math.min(Math.max(speed, 0) / MAX_SPEED, 1);
  w.bowX = ex;
  w.bowZ = ez;
  w.bowS = s;
  if (speed > 0.3 && Math.hypot(ex - w.lastX, ez - w.lastZ) > Math.max(0.8, speed * 0.25)) {
    w.x[w.head] = ex;
    w.z[w.head] = ez;
    w.t[w.head] = t;
    w.s[w.head] = s;
    w.head = (w.head + 1) % RING;
    w.lastX = ex;
    w.lastZ = ez;
  }
}

export function wakeLife(w: Wake, i: number, t: number): number {
  return Math.max(0, 1 - (t - w.t[i]!) / WAKE_LIFE);
}

/**
 * Write the uniform array (WAKE_N * 4 floats: x, z, life 1->0, speed / max) in local coordinates (world - origin),
 * oldest first, then the live bow point last; the shader joins neighbours into segments.
 */
export function packWake(w: Wake, t: number, out: Float32Array, ox = 0, oz = 0): void {
  for (let k = 0; k < RING; k++) {
    const i = (w.head + k) % RING;
    out[k * 4] = w.x[i]! - ox;
    out[k * 4 + 1] = w.z[i]! - oz;
    out[k * 4 + 2] = wakeLife(w, i, t);
    out[k * 4 + 3] = w.s[i]!;
  }
  out[RING * 4] = w.bowX - ox;
  out[RING * 4 + 1] = w.bowZ - oz;
  out[RING * 4 + 2] = 1;
  out[RING * 4 + 3] = w.bowS;
}
