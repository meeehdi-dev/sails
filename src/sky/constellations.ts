// PURE constellations (no three, no DOM): constellation k is a pure function of (seed, k), and so is the twinkle that hints at
// its next hidden star, so every player sees the same sky. Shapes are hand-authored cozy figures on a [-1, 1] square; each k
// picks one (a seeded shuffle, so neighbours differ), then flips, tilts and places it on the dome.
import { WORLD_EPOCH_MS, worldClock, type WorldClock } from '../world/clock.ts';
import { hash3, mulberry32 } from '../world/rng.ts';
import { smoothstep } from './time.ts';
import type { Weather } from './weather.ts';

type P = readonly [number, number];
type E = readonly [number, number];
interface Shape {
  noun: string;
  pts: readonly P[];
  lines: readonly E[];
}

// APPEND-ONLY: a constellation's shape is its index here (after a seeded shuffle), so reordering or inserting would change what
// every player has already found. Fix a shape's points only before it ships.
const SHAPES: readonly Shape[] = [
  {
    noun: 'Heron',
    pts: [
      [-0.95, 0.72],
      [-0.72, 0.8],
      [-0.55, 0.58],
      [-0.35, 0.38],
      [-0.55, 0.15],
      [-0.3, -0.1],
      [0.35, 0],
      [0.88, -0.2],
      [0.2, -0.3],
      [0.08, -0.62],
      [0, -0.95],
      [0.3, -0.62],
      [0.28, -0.95],
      [-0.82, 0.97],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [8, 5],
      [8, 9],
      [9, 10],
      [8, 11],
      [11, 12],
      [1, 13],
    ],
  },
  {
    noun: 'Whale',
    pts: [
      [-1, -0.05],
      [-0.7, 0.3],
      [-0.2, 0.38],
      [0.3, 0.25],
      [0.7, 0],
      [0.88, 0.5],
      [1, -0.4],
      [-0.55, 0.34],
      [0.3, -0.3],
      [-0.2, -0.42],
      [-0.7, -0.3],
      [-0.6, 0.7],
      [-0.8, 0.92],
      [-0.4, 0.92],
      [-0.1, -0.72],
      [0.95, 0.02],
    ],
    lines: [
      [0, 1],
      [1, 7],
      [7, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [4, 6],
      [4, 8],
      [8, 9],
      [9, 10],
      [10, 0],
      [7, 11],
      [11, 12],
      [11, 13],
      [9, 14],
      [5, 15],
      [6, 15],
    ],
  },
  {
    noun: 'Lantern',
    pts: [
      [-0.2, 0.92],
      [0, 1],
      [0.2, 0.92],
      [-0.22, 0.7],
      [0.22, 0.7],
      [-0.5, 0.5],
      [0.5, 0.5],
      [-0.5, -0.55],
      [0.5, -0.55],
      [-0.35, -0.85],
      [0.35, -0.85],
      [0, 0.3],
      [-0.14, 0],
      [0.14, 0],
      [0, -0.25],
    ],
    lines: [
      [0, 1],
      [1, 2],
      [0, 3],
      [2, 4],
      [3, 4],
      [3, 5],
      [4, 6],
      [5, 6],
      [5, 7],
      [6, 8],
      [7, 8],
      [7, 9],
      [8, 10],
      [9, 10],
      [11, 12],
      [11, 13],
      [12, 14],
      [13, 14],
    ],
  },
  {
    noun: 'Teapot',
    pts: [
      [0, 0.85],
      [-0.3, 0.55],
      [0.3, 0.55],
      [-0.52, 0.35],
      [0.52, 0.35],
      [-0.65, -0.1],
      [0.65, -0.1],
      [-0.5, -0.55],
      [0.5, -0.55],
      [-0.25, -0.72],
      [0.25, -0.72],
      [-0.82, 0.1],
      [-0.98, 0.5],
      [0.85, 0.3],
      [0.92, -0.15],
    ],
    lines: [
      [0, 1],
      [0, 2],
      [1, 2],
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 6],
      [5, 7],
      [6, 8],
      [7, 9],
      [8, 10],
      [9, 10],
      [5, 11],
      [11, 12],
      [4, 13],
      [13, 14],
      [14, 6],
    ],
  },
  {
    noun: 'Cat',
    pts: [
      [-0.45, 0.95],
      [0.05, 0.95],
      [-0.6, 0.5],
      [0.2, 0.5],
      [-0.2, 0.28],
      [-0.2, 0.72],
      [-0.5, 0],
      [0.1, 0],
      [-0.62, -0.55],
      [0.4, -0.5],
      [-0.6, -0.8],
      [-0.15, -0.8],
      [0.35, -0.8],
      [0.7, -0.3],
      [0.9, 0],
      [0.8, 0.35],
      [0.55, 0.45],
    ],
    lines: [
      [0, 2],
      [2, 4],
      [4, 3],
      [3, 1],
      [0, 5],
      [5, 1],
      [2, 6],
      [3, 7],
      [6, 8],
      [7, 9],
      [8, 10],
      [10, 11],
      [11, 12],
      [12, 9],
      [9, 13],
      [13, 14],
      [14, 15],
      [15, 16],
    ],
  },
  {
    noun: 'Anchor',
    pts: [
      [0, 0.95],
      [-0.45, 0.5],
      [0.45, 0.5],
      [0, 0.5],
      [0, -0.9],
      [-0.35, -0.78],
      [-0.7, -0.6],
      [-0.9, -0.25],
      [-0.62, -0.2],
      [0.35, -0.78],
      [0.7, -0.6],
      [0.9, -0.25],
      [0.62, -0.2],
      [0, -0.2],
    ],
    lines: [
      [0, 3],
      [1, 3],
      [3, 2],
      [3, 13],
      [13, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [4, 9],
      [9, 10],
      [10, 11],
      [11, 12],
    ],
  },
  {
    noun: 'Kite',
    pts: [
      [0, 0.95],
      [-0.55, 0.3],
      [0.55, 0.3],
      [0, -0.45],
      [0, 0.3],
      [-0.28, 0.62],
      [0.28, 0.62],
      [-0.28, -0.08],
      [0.28, -0.08],
      [0.12, -0.6],
      [-0.1, -0.72],
      [0.14, -0.84],
      [-0.08, -0.95],
    ],
    lines: [
      [0, 5],
      [5, 1],
      [1, 7],
      [7, 3],
      [3, 8],
      [8, 2],
      [2, 6],
      [6, 0],
      [0, 4],
      [4, 3],
      [1, 4],
      [4, 2],
      [3, 9],
      [9, 10],
      [10, 11],
      [11, 12],
    ],
  },
  {
    noun: 'Turtle',
    pts: [
      [0, 0.95],
      [-0.15, 0.7],
      [0.15, 0.7],
      [-0.3, 0.45],
      [0.3, 0.45],
      [-0.55, 0.0],
      [0.55, 0.0],
      [-0.3, -0.45],
      [0.3, -0.45],
      [-0.95, 0.4],
      [0.95, 0.4],
      [-0.8, -0.6],
      [0.8, -0.6],
      [0, -0.9],
      [0, 0.0],
    ],
    lines: [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 4],
      [3, 5],
      [4, 6],
      [5, 7],
      [6, 8],
      [7, 8],
      [3, 9],
      [9, 5],
      [4, 10],
      [10, 6],
      [7, 11],
      [8, 12],
      [7, 13],
      [8, 13],
      [14, 3],
      [14, 4],
      [14, 7],
      [14, 8],
    ],
  },
];

const ADJECTIVES = ['Sleeping', 'Gentle', 'Drifting', 'Silver', 'Patient', 'Wandering', 'Little', 'Midnight'] as const;

export interface Star {
  /** Unit direction on the dome (y up). */
  x: number;
  y: number;
  z: number;
  /** Position on the flat star map: upright (the sky tilt is dropped; mirrored like the sky), in [-1, 1], y up. */
  mx: number;
  my: number;
  /** Relative brightness 0.9..1.4. */
  size: number;
}
export interface Constellation {
  k: number;
  name: string;
  stars: Star[];
  lines: readonly E[];
}

const GOLDEN = 2.399963;
const orders = new Map<number, readonly number[]>(); // the shuffle, once per seed (shapeFor runs every frame)
const shapeOrder = (seed: number): readonly number[] => {
  let o = orders.get(seed);
  if (o) return o;
  const rnd = mulberry32(hash3(seed, 0, 0x5a9e)),
    a = SHAPES.map((_, i) => i);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  orders.set(seed, (o = a));
  return o;
};
const shapeFor = (k: number, seed: number): Shape => SHAPES[shapeOrder(seed)[k % SHAPES.length]!]!;

/** How many stars constellation k has (12..20), without building it. */
export const starCount = (k: number, seed: number): number => shapeFor(k, seed).pts.length;

/** Constellation k of the world `seed`: the same shape, name and place for everyone. */
export function constellation(k: number, seed: number): Constellation {
  const shape = shapeFor(k, seed),
    rnd = mulberry32(hash3(seed, k, 0xc0575)),
    az = k * GOLDEN + rnd() * 6.283 * 0.2,
    el = 0.7 + rnd() * 0.35, // 40..60 degrees: even the lowest star clears the horizon
    rot = (rnd() - 0.5) * 1.0,
    flip = rnd() < 0.5 ? -1 : 1,
    s = 0.27 + rnd() * 0.05,
    adj = ADJECTIVES[(Math.floor(k / SHAPES.length) + hash3(seed, shape.noun.length, 7)) % ADJECTIVES.length]!;
  const ch = Math.cos(el),
    sa = Math.sin(az),
    ca = Math.cos(az),
    se = Math.sin(el);
  // forward c, up n (toward the zenith), right e = c x n
  const cx = ch * sa,
    cy = se,
    cz = ch * ca,
    nx = -se * sa,
    ny = ch,
    nz = -se * ca,
    ex = cy * nz - cz * ny,
    ey = cz * nx - cx * nz,
    ez = cx * ny - cy * nx;
  const cr = Math.cos(rot),
    sr = Math.sin(rot);
  const stars = shape.pts.map(([px, py]): Star => {
    const fx = px * flip,
      rx = fx * cr - py * sr,
      ry = fx * sr + py * cr,
      dx = cx + s * (rx * ex + ry * nx),
      dy = cy + s * (rx * ey + ry * ny),
      dz = cz + s * (rx * ez + ry * nz),
      l = Math.hypot(dx, dy, dz);
    return { x: dx / l, y: dy / l, z: dz / l, mx: fx, my: py, size: 0.9 + rnd() * 0.5 };
  });
  return { k, name: `The ${adj} ${shape.noun}`, stars, lines: shape.lines };
}

// A night lasts about 11 real minutes and half the slots land in daylight, so 5-minute slots give a twinkle about every 10 min of play.
export const TWINKLE_EVERY = 300;
export const TWINKLE_LEN = 22;
const clock: WorldClock = { worldSec: 0, hour: 0, day: 0, moon: 0, night: false };

/** Seconds into this slot's twinkle window (negative or past TWINKLE_LEN: none). */
const windowPhase = (worldSec: number): number => {
  const slot = Math.floor(worldSec / TWINKLE_EVERY),
    off = 30 + (hash3(slot, 0x7a1, 3) / 4294967296) * (TWINKLE_EVERY - 60 - TWINKLE_LEN);
  return worldSec - slot * TWINKLE_EVERY - off;
};

/** 0..1 envelope of the current twinkle window (0 outside it): fades in and out over a few seconds. */
export function twinkleEnv(worldSec: number): number {
  const p = windowPhase(worldSec);
  return p < 0 || p >= TWINKLE_LEN ? 0 : smoothstep(p, 0, 3) * (1 - smoothstep(p, TWINKLE_LEN - 4, TWINKLE_LEN));
}

const clearSky = (w: Weather): boolean =>
  w.mist < 0.15 && w.rain < 0.05 && w.drizzle < 0.05 && w.thunder < 0.05 && w.grey < 0.45;

/**
 * Index of the hidden star of `c` that twinkles at `worldSec`, or -1. `found` is a bitmask of the stars already found.
 * Every slot (see TWINKLE_EVERY) one unfound star twinkles for ~20 s, only at night under a clear sky. Allocation-free.
 */
export function twinkleAt(worldSec: number, c: Constellation, found: number, weather: Weather): number {
  if (twinkleEnv(worldSec) <= 0 || !clearSky(weather)) return -1;
  if (!worldClock(WORLD_EPOCH_MS + worldSec * 1000, clock).night) return -1;
  // A fixed order per slot (start + j * a prime > 20 walks every index once): the first unfound star in it twinkles, so finding
  // other stars mid-window never changes which star shines.
  const n = c.stars.length,
    h = hash3(Math.floor(worldSec / TWINKLE_EVERY), c.k, 11),
    stride = STRIDES[h % STRIDES.length]!,
    start = (h >>> 8) % n;
  for (let j = 0; j < n; j++) {
    const i = (start + j * stride) % n;
    if (!((found >> i) & 1)) return i;
  }
  return -1;
}
const STRIDES = [23, 29, 31, 37] as const;
