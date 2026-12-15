// PURE leg path: a gently wandering line between two points, for the chart's solved legs. No three import.
import { mulberry32 } from '../world/rng.ts';

/** Interleaved x,z points from (x0,z0) to (x1,z1); endpoints exact, deterministic from `seed`. */
export function legPath(x0: number, z0: number, x1: number, z1: number, seed: number): Float32Array {
  const dx = x1 - x0,
    dz = z1 - z0,
    len = Math.hypot(dx, dz),
    n = Math.round(Math.min(48, Math.max(12, len / 40))),
    out = new Float32Array((n + 1) * 2),
    rnd = mulberry32(seed),
    amp = Math.min(0.07 * len, 150),
    f1 = 1 + rnd() * 1.5,
    f2 = 2.5 + rnd() * 2.5,
    p1 = rnd() * Math.PI * 2,
    p2 = rnd() * Math.PI * 2,
    nx = len > 0 ? -dz / len : 0,
    nz = len > 0 ? dx / len : 0;
  for (let k = 0; k <= n; k++) {
    const t = k / n,
      zig = rnd() * 2 - 1; // drawn every step so the stream stays aligned
    const off =
      k === 0 || k === n
        ? 0
        : amp *
          Math.sin(Math.PI * t) *
          (0.5 * Math.sin(f1 * 2 * Math.PI * t + p1) + 0.3 * Math.sin(f2 * 2 * Math.PI * t + p2) + 0.2 * zig);
    out[k * 2] = x0 + dx * t + nx * off;
    out[k * 2 + 1] = z0 + dz * t + nz * off;
  }
  return out;
}
