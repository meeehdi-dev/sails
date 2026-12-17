// PURE island shore profile (no three): seabed height as a function of the distance from the island centre / gen radius `r`.
// Distances (rho) are in units of the gen radius r; the profile is authored in units of the waterline radius R = SHORE * r.
import { hash3 } from './rng.ts';

/** Waterline radius as a multiple of the gen radius (a gen r of 8-22 is 18-51 m of land, a city up to 44 is 101 m). */
export const SHORE = 2.3;
export const SAND_TOP = 0.7;
/** [distance / R, y] knots: plateau, dry beach (~1:20), a short swash strip (~1-2 m on a medium island), then a steep
 * drop into the deep (below the seabed plane at -9), so there's no wide submerged shelf to get stuck on. */
const PROFILE_R: readonly (readonly [number, number])[] = [
  [0, SAND_TOP],
  [0.5, SAND_TOP],
  [1, 0],
  [1.05, -0.5],
  [1.12, -3],
  [1.25, -8],
  [1.45, -12],
  [1.7, -15],
];
/** The same, in units of r. */
export const PROFILE: readonly (readonly [number, number])[] = PROFILE_R.map(([u, y]) => [u * SHORE, y]);
/** Radial positions of the mesh rings (/ R): the profile knots plus mid-points. */
const RINGS_R = [0, 0.3, 0.5, 0.75, 0.9, 1, 1.025, 1.05, 1.085, 1.12, 1.18, 1.25, 1.35, 1.45, 1.7];
export const RINGS: readonly number[] = RINGS_R.map((u) => u * SHORE);
export const SEGMENTS = 48;
/** Visible outer edge of the mesh (/ r). */
export const MAX_RHO = 1.7 * SHORE;
/** Grass cone radius (/ r): the plateau edge is at 0.5 R. */
export const GRASS = 0.45 * SHORE;
/** Grass hill height (m) for gen height h: a gentle hill. */
export const hillH = (h: number): number => Math.max(3, h * 0.5);

/** Ground height at distance ρ·r from the island centre (ρ is relative, noise-free). */
export function shoreY(rho: number): number {
  for (let i = 1; i < PROFILE.length; i++) {
    const [r1, y1] = PROFILE[i]!,
      [r0, y0] = PROFILE[i - 1]!;
    if (rho <= r1) return y0 + ((rho - r0) / (r1 - r0)) * (y1 - y0);
  }
  return PROFILE[PROFILE.length - 1]![1];
}

/** First ρ (outward from the waterline) where the noise-free ground is `y` m (y < 0). */
function rhoAtDepth(y: number): number {
  for (let i = 1; i < PROFILE.length; i++) {
    const [r1, y1] = PROFILE[i]!,
      [r0, y0] = PROFILE[i - 1]!;
    if (r0 >= SHORE && y1 <= y) return r0 + ((y - y0) / (y1 - y0)) * (r1 - r0);
  }
  return MAX_RHO;
}
/** The boat grounds here (/ r): at the end of the swash strip, where the bottom starts to drop. */
export const GROUND = rhoAtDepth(-0.5);

const AMP = [0.045, 0.035, 0.02, 0.01],
  HARM = [2, 3, 5, 7];
/** Shoreline radial scale (0.89-1.11) at angle `a`: 4 harmonics with a random phase per island (deterministic from its position). */
export function shoreScale(x: number, z: number, a: number): number {
  let s = 1;
  for (let i = 0; i < HARM.length; i++) {
    const ph = ((hash3(Math.round(x * 4), Math.round(z * 4), 0x5047 + i) >>> 0) / 4294967296) * Math.PI * 2;
    s += AMP[i]! * Math.sin(HARM[i]! * a + ph);
  }
  return s;
}

/** Apply the shoreline scale `s` at ρ: none on the plateau, full from the waterline outward. */
export function ringScale(s: number, rho: number): number {
  const t = Math.min(1, Math.max(0, (rho / SHORE - 0.4) / 0.6));
  return 1 + (s - 1) * t * t * (3 - 2 * t);
}

/** Ground height at world (px, pz) for the island at (x, z) with gen radius r, including the shoreline wobble. */
export function groundY(x: number, z: number, r: number, px: number, pz: number): number {
  const a = Math.atan2(pz - z, px - x),
    d = Math.hypot(px - x, pz - z) / r,
    s = shoreScale(x, z, a);
  let rho = d;
  for (let i = 0; i < 4; i++) rho = d / ringScale(s, rho); // invert d = rho * ringScale(rho)
  return shoreY(rho);
}

/** Waterline outline of the island at (x, z): SEGMENTS interleaved (dx, dz) offsets in metres from its centre. */
export function coastline(x: number, z: number, r: number): Float32Array {
  const out = new Float32Array(SEGMENTS * 2);
  for (let k = 0; k < SEGMENTS; k++) {
    const a = (k / SEGMENTS) * Math.PI * 2,
      d = r * SHORE * shoreScale(x, z, a);
    out[k * 2] = Math.cos(a) * d;
    out[k * 2 + 1] = Math.sin(a) * d;
  }
  return out;
}
