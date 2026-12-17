// PURE chart paths: a gently wandering line between two points (solved legs) and a wobbly closed search zone (current poem steps). No three import.
import { mulberry32 } from '../world/rng.ts';
import { MILE } from '../ui/mapview.ts';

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

/**
 * Closed wobbly loop, an invisible trigger zone (48 x,z pairs, not repeating the first point) of about half a mile radius (or `r`) around a step's target: the
 * centre is offset by a seeded amount so the target (and its solve zone `rad`) stays inside but is not the middle.
 */
export function areaPath(x: number, z: number, rad: number, seed: number, r = 0.5 * MILE): Float32Array {
  const rnd = mulberry32(seed),
    ang = rnd() * Math.PI * 2,
    off = rnd() * Math.max(0, Math.min(0.5 * r, 0.8 * r - rad)),
    cx = x + Math.cos(ang) * off,
    cz = z + Math.sin(ang) * off,
    p1 = rnd() * Math.PI * 2,
    p2 = rnd() * Math.PI * 2,
    p3 = rnd() * Math.PI * 2,
    out = new Float32Array(AREA_PTS * 2);
  for (let k = 0; k < AREA_PTS; k++) {
    const t = (k / AREA_PTS) * Math.PI * 2,
      rr = r * (1 + 0.06 * Math.sin(2 * t + p1) + 0.04 * Math.sin(3 * t + p2) + 0.03 * Math.sin(5 * t + p3));
    out[k * 2] = cx + Math.cos(t) * rr;
    out[k * 2 + 1] = cz + Math.sin(t) * rr;
  }
  return out;
}
const AREA_PTS = 48;

/** Even-odd ray cast: is (x,z) inside the closed interleaved loop `pts`? */
export function insideLoop(pts: Float32Array, x: number, z: number): boolean {
  let inside = false;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2]!,
      zi = pts[i * 2 + 1]!,
      xj = pts[j * 2]!,
      zj = pts[j * 2 + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
