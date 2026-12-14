// PURE firework look (no three): what a burst of the shared schedule looks like, from the same per-burst key the audio uses
// (audio/fireworkmix.ts `burstPick`), so sound and picture agree: the shells and their offsets (Shell.dt) and the crackle tail
// (crackleAt) ARE the audio's. render/festive.ts packs a Look into uniforms; its vertex shader draws every star from them.
import { MAX_SHELLS, burstPick, newShell, type Shell } from '../audio/fireworkmix.ts';
import { mulberry32 } from './rng.ts';

/** Real shell types. The shader branches on these numbers. */
export const SHAPE = {
  peony: 0, // a round sphere of stars
  chrysanthemum: 1, // a sphere whose stars leave tails
  willow: 2, // long drooping golden trails that hang and fall
  palm: 3, // a few thick arms that rise and curve, over a trunk trail
  ring: 4, // a flat ring, tilted at random
  crossette: 5, // stars that split into four mid-flight
  strobe: 6, // glittering, blinking stars
  doubleBreak: 7, // an inner shell of a second colour
} as const;
export const SHAPE_COUNT = 8;
/** Relative odds of each shape (same order as SHAPE). */
const WEIGHTS = [0.18, 0.16, 0.14, 0.1, 0.1, 0.1, 0.08, 0.14];

/** Seconds the crackle cloud keeps popping after `crackleAt`. */
export const CRACKLE_S = 1.4;
/** Longest a burst can still show (s after its first break): lets the renderer bound its window. Covers the last shell + burn + trail. */
export const LOOK_LIFE = 8;

/** Real firework colours (display space): red, green, blue, gold, silver, violet. */
const PALETTE: readonly (readonly [number, number, number])[] = [
  [1, 0.2, 0.14],
  [0.3, 1, 0.4],
  [0.3, 0.5, 1],
  [1, 0.76, 0.28],
  [0.92, 0.96, 1],
  [0.72, 0.34, 1],
];

export interface Look {
  shape: number;
  /** Shells (audio's cluster): the first `n` entries; dt = seconds after the burst each breaks. */
  n: number;
  shells: Shell[];
  crackle: boolean;
  crackleAt: number;
  r1: number;
  g1: number;
  b1: number;
  r2: number;
  g2: number;
  b2: number;
  /** Stars alternate between the two colours. */
  two: boolean;
  /** Outward speed (m/s) of a star of a lone shell, drag (1/s), gravity (m/s^2), burn time (s), fade exponent, trail length (s). */
  speed: number;
  drag: number;
  gravity: number;
  burn: number;
  fade: number;
  trail: number;
  /** Fraction of the star budget used, crossette split time (s), star size multiplier (scales the burst radius), ring plane normal, palm arm count, strobe blink rate (Hz), 0..1 seed for the shader's hashes. */
  stars: number;
  split: number;
  size: number;
  nx: number;
  ny: number;
  nz: number;
  arms: number;
  strobeHz: number;
  seed: number;
}
export const newLook = (): Look => ({
  shape: 0,
  n: 1,
  shells: Array.from({ length: MAX_SHELLS }, newShell),
  crackle: false,
  crackleAt: 0,
  r1: 1,
  g1: 1,
  b1: 1,
  r2: 1,
  g2: 1,
  b2: 1,
  two: false,
  speed: 50,
  drag: 1.3,
  gravity: 6,
  burn: 3.5,
  fade: 1,
  trail: 0,
  stars: 1,
  split: 1,
  size: 1,
  nx: 0,
  ny: 1,
  nz: 0,
  arms: 6,
  strobeHz: 8,
  seed: 0,
});

/** vec4 rows per burst in the uniform array. */
export const LOOK_ROWS = 9;
export const LOOK_FLOATS = LOOK_ROWS * 4;
const TOTAL_WEIGHT = WEIGHTS.reduce((a, b) => a + b, 0);

/**
 * Fills `out` from a burst key (deterministic: same key, same look). Per burst, not per frame (it builds a small PRNG closure).
 */
export function burstLook(key: number, out: Look): Look {
  const pick = burstPick(key, out.shells),
    r = mulberry32((key ^ 0x5bd1e995) >>> 0),
    u = (a: number, b: number): number => a + r() * (b - a);
  out.n = pick.n;
  out.crackle = pick.crackle;
  out.crackleAt = pick.crackleAt;
  let w = r() * TOTAL_WEIGHT,
    s = 0;
  while (s < SHAPE_COUNT - 1 && w >= WEIGHTS[s]!) w -= WEIGHTS[s++]!;
  out.shape = s;
  // colours: willow is golden (sometimes silver), strobe glitters silver/gold, the rest take any palette colour
  const c1 =
      s === SHAPE.willow
        ? r() < 0.8
          ? 3
          : 4
        : s === SHAPE.strobe
          ? r() < 0.6
            ? 4
            : 3
          : Math.floor(r() * PALETTE.length),
    c2 = (c1 + 1 + Math.floor(r() * (PALETTE.length - 1))) % PALETTE.length,
    p1 = PALETTE[c1]!,
    p2 = PALETTE[c2]!;
  [out.r1, out.g1, out.b1] = p1;
  [out.r2, out.g2, out.b2] = p2;
  out.two = s === SHAPE.doubleBreak || (s !== SHAPE.willow && s !== SHAPE.strobe && r() < 0.3);
  out.size = u(0.85, 1.25);
  out.stars = u(0.6, 1);
  out.split = u(0.8, 1.2);
  out.arms = 5 + Math.floor(r() * 4);
  out.strobeHz = u(6, 12);
  out.seed = Math.floor(r() * 16777216) / 16777216;
  // physics per shape (shader: radius = speed (1 - e^-drag t) / drag, droop = gravity t^2 / 2)
  const lone = s === SHAPE.willow;
  out.speed = u(58, 78) * (s === SHAPE.palm ? 0.85 : s === SHAPE.ring ? 0.8 : lone ? 1.1 : 1);
  out.drag = lone ? u(1.6, 2) : s === SHAPE.strobe ? u(1.8, 2.4) : u(1.1, 1.5);
  out.gravity = lone ? u(5, 7.5) : s === SHAPE.palm ? u(4, 6) : s === SHAPE.ring ? u(1, 2.5) : u(1.2, 3.6);
  out.burn =
    (lone ? u(4.6, 5.8) : s === SHAPE.palm ? u(3.4, 4.4) : s === SHAPE.strobe ? u(3.8, 5) : u(2.6, 4.4)) *
    (pick.crackle ? 0.85 : 1);
  out.fade = lone ? u(0.5, 0.8) : u(0.8, 1.6);
  out.trail = lone
    ? u(0.7, 1)
    : s === SHAPE.chrysanthemum || s === SHAPE.palm
      ? u(0.35, 0.5)
      : s === SHAPE.crossette
        ? 0.25
        : 0;
  // ring plane: any tilt, never edge-on to the lens by rule (random is fine: a tilted ring)
  const az = u(0, Math.PI * 2),
    el = u(0.15, 1.45),
    ce = Math.cos(el);
  out.nx = Math.cos(az) * ce;
  out.ny = Math.sin(el);
  out.nz = Math.sin(az) * ce;
  return out;
}

/** Writes a look into `o..o+LOOK_FLOATS` of a uniform array, one vec4 per row: 0 (x y z age) and 8 (alpha stars split _) belong to the
 * caller's per-frame update; 1 colour1 shape | 2 colour2 seed | 3 speed gravity drag burn | 4 shells crackleAt two fade |
 * 5 ring normal trail | 6 dt0..dt3 | 7 dt4 size arms strobeHz. */
export function packLook(l: Look, a: Float32Array, o: number): void {
  a[o + 4] = l.r1;
  a[o + 5] = l.g1;
  a[o + 6] = l.b1;
  a[o + 7] = l.shape;
  a[o + 8] = l.r2;
  a[o + 9] = l.g2;
  a[o + 10] = l.b2;
  a[o + 11] = l.seed;
  a[o + 12] = l.speed;
  a[o + 13] = l.gravity;
  a[o + 14] = l.drag;
  a[o + 15] = l.burn;
  a[o + 16] = l.n;
  a[o + 17] = l.crackle ? l.crackleAt : -1;
  a[o + 18] = l.two ? 1 : 0;
  a[o + 19] = l.fade;
  a[o + 20] = l.nx;
  a[o + 21] = l.ny;
  a[o + 22] = l.nz;
  a[o + 23] = l.trail;
  for (let i = 0; i < MAX_SHELLS; i++) a[o + 24 + i] = i < l.n ? l.shells[i]!.dt : 0;
  a[o + 29] = l.size;
  a[o + 30] = l.arms;
  a[o + 31] = l.strobeHz;
  a[o + 33] = l.stars;
  a[o + 34] = l.split;
}
