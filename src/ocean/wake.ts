// PURE ring buffer of wake points + packing into the uWake uniform (x, z, life 1->0, speed / MAX_SPEED).
import { MAX_SPEED } from '../boat/physics.ts';

export const WAKE_N = 32;
export const WAKE_LIFE = 8;

export interface Wake {
  x: Float64Array;
  z: Float64Array;
  t: Float64Array;
  s: Float64Array;
  head: number;
  lastX: number;
  lastZ: number;
}

export function createWake(): Wake {
  return {
    x: new Float64Array(WAKE_N),
    z: new Float64Array(WAKE_N),
    t: new Float64Array(WAKE_N).fill(-1e9),
    s: new Float64Array(WAKE_N),
    head: 0,
    lastX: 0,
    lastZ: 0,
  };
}

/** Drop a wake point at the stern when the boat has moved far enough since the last one. */
export function pushWake(w: Wake, bx: number, bz: number, yaw: number, speed: number, t: number): void {
  const ex = bx + Math.sin(yaw) * 1.4,
    ez = bz + Math.cos(yaw) * 1.4;
  if (speed > 0.3 && Math.hypot(ex - w.lastX, ez - w.lastZ) > Math.max(0.8, speed * 0.25)) {
    w.x[w.head] = ex;
    w.z[w.head] = ez;
    w.t[w.head] = t;
    w.s[w.head] = Math.min(speed / MAX_SPEED, 1);
    w.head = (w.head + 1) % WAKE_N;
    w.lastX = ex;
    w.lastZ = ez;
  }
}

export function wakeLife(w: Wake, i: number, t: number): number {
  return Math.max(0, 1 - (t - w.t[i]!) / WAKE_LIFE);
}

/** Write the uniform array (WAKE_N * 4 floats) in local coordinates (world - origin). */
export function packWake(w: Wake, t: number, out: Float32Array, ox = 0, oz = 0): void {
  for (let i = 0; i < WAKE_N; i++) {
    out[i * 4] = w.x[i]! - ox;
    out[i * 4 + 1] = w.z[i]! - oz;
    out[i * 4 + 2] = wakeLife(w, i, t);
    out[i * 4 + 3] = w.s[i]!;
  }
}
