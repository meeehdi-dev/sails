// PURE seeded hashing / PRNG (no three). Same inputs always give the same uint32 on every machine.
const rotl = (x: number, r: number): number => (x << r) | (x >>> (32 - r));

function mix(h: number, k: number): number {
  k = Math.imul(k, 0xcc9e2d51);
  k = rotl(k, 15);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = rotl(h, 13);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

/** Murmur3-style hash of three integers -> uint32. */
export function hash3(a: number, b: number, c: number): number {
  let h = mix(mix(mix(0x9747b28c, a | 0), b | 0), c | 0);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** mulberry32: returns a function giving floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** PRNG stream for one world cell. */
export const cellRng = (cx: number, cz: number, seed: number): (() => number) => mulberry32(hash3(cx, cz, seed));

/** FNV-1a over UTF-16 code units -> uint32. */
export function seedFromString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** `?seed=` value: integers (up to 2^32) are used as-is, anything else is hashed. */
export function parseSeed(raw: string): number {
  const s = raw.trim();
  if (/^\d{1,10}$/.test(s) && Number(s) < 2 ** 32) return Number(s);
  return seedFromString(s);
}

const lattice = (x: number, y: number, z: number, seed: number): number => hash3(x ^ seed, y, z) / 4294967296;

/** Smooth 3D value noise in [0, 1) (seeded, deterministic). */
export function noise3(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    zi = Math.floor(z);
  const s = (t: number): number => t * t * (3 - 2 * t);
  const u = s(x - xi),
    v = s(y - yi),
    w = s(z - zi);
  const l = (a: number, b: number, t: number): number => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number): number => lattice(xi + dx, yi + dy, zi + dz, seed);
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v),
    l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

/** Smoothstep of x between a and b (0..1). */
export const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
