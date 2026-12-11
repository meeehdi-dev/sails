// PURE island shore profile (no three): seabed height as a function of the distance from the island centre / gen radius.
import { hash3 } from './rng.ts';

/** Waterline radius (x gen radius) and the radius where the boat grounds (matches gen's SAND). */
export const SHORE = 1.15;
export const SAND_TOP = 0.8;
/** The boat grounds here (x r): the shelf is ~0.7 m deep. */
export const GROUND = 1.3;
/** [distance / r, y] knots: plateau, dry beach, wet shelf, drop-off, deep slope (below the seabed plane at -9). */
export const PROFILE: readonly (readonly [number, number])[] = [
  [0, SAND_TOP], [0.8, SAND_TOP], [SHORE, 0], [1.6, -1.2], [2.2, -6], [3, -12],
];
/** Radial positions of the mesh rings (a profile knot or a mid-point of each segment). */
export const RINGS: readonly number[] = [0, 0.5, 0.8, 0.97, SHORE, 1.38, 1.6, 1.9, 2.2, 2.6, 3];
export const SEGMENTS = 30;

/** Ground height at distance ρ·r from the island centre (ρ is relative, noise-free). */
export function shoreY(rho: number): number {
  for (let i = 1; i < PROFILE.length; i++) {
    const [r1, y1] = PROFILE[i]!, [r0, y0] = PROFILE[i - 1]!;
    if (rho <= r1) return y0 + ((rho - r0) / (r1 - r0)) * (y1 - y0);
  }
  return PROFILE[PROFILE.length - 1]![1];
}

/** Per-segment radial scale (1 ± 3%): the shoreline is not a perfect circle. Deterministic from the island position. */
export function shoreNoise(x: number, z: number, k: number): number {
  return 1 + 0.03 * (((hash3(Math.round(x * 4), Math.round(z * 4), 0x5047 + (k % SEGMENTS)) >>> 0) / 4294967296) * 2 - 1);
}
