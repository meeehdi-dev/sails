// PURE cairn stack solver (no three). Stone `i` of cairn `id` gets its size and shape from hash(id, i) and rests on a
// heightfield of everything below it: each stone sinks onto the highest support under its footprint, so it never floats and
// never overlaps an older stone. A stone is only ever placed once, so adding one never moves the others, and the whole
// stack is O(n) (about 50 grid cells per stone). The pile widens with the cube root of the count (a cone, base ~ 0.3 m at
// one stone, never wider than CAIRN_R: past ~300 stones the pile only grows taller) and a stone that would stand too steep rolls outward.
import { hash3, mulberry32, seedFromString } from '../world/rng.ts';

// Only + - * / and sqrt (all exactly rounded by IEEE 754) are used below: no Math.sin/cos/pow/cbrt, whose last bits differ between
// engines. Positions are therefore bit-identical everywhere, which the server and every client rely on.
const TAU = 6.283185307179586;
/** sin and cos of `t` turns (t in [0, 1)), by Taylor polynomials on the octant-reduced angle. */
function sincos(t: number, out: { s: number; c: number }): void {
  const q = Math.floor(t * 4 + 0.5), // nearest quarter turn
    x = (t - q * 0.25) * TAU,
    x2 = x * x,
    sn = x * (1 + x2 * (-1 / 6 + x2 * (1 / 120 + x2 * (-1 / 5040 + x2 * (1 / 362880 + x2 * (-1 / 39916800)))))),
    cs =
      1 +
      x2 * (-1 / 2 + x2 * (1 / 24 + x2 * (-1 / 720 + x2 * (1 / 40320 + x2 * (-1 / 3628800 + x2 * (1 / 479001600))))));
  switch (q & 3) {
    case 0:
      out.s = sn;
      out.c = cs;
      break;
    case 1:
      out.s = cs;
      out.c = -sn;
      break;
    case 2:
      out.s = -sn;
      out.c = -cs;
      break;
    default:
      out.s = -cs;
      out.c = sn;
  }
}
/** Cube root by a fixed number of Newton steps (n >= 0). */
function cbrt(n: number): number {
  if (n <= 0) return 0;
  let x = n < 8 ? 1.5 : n / 4;
  for (let i = 0; i < 30; i++) x = (2 * x + n / (x * x)) / 3;
  return x;
}
const SC = { s: 0, c: 0 };

/** One stone of a cairn's story. `by` is null for the villagers' founding stone; `mine` is you (the server's player id in S26). */
export interface Stone {
  /** Client-generated id the server echoes (null for the founding stone). */
  id: string | null;
  by: string | null;
  at: number;
  mine: boolean;
}

/** The rule: you can't place two stones in a row on the same cairn. */
export const canPlace = (stones: readonly Stone[]): boolean => !stones[stones.length - 1]?.mine;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Tomás · 2 Dec 2026", or "placed by the villagers" for the founding stone. */
export function stoneLabel(s: Stone): string {
  if (s.by === null) return 'placed by the villagers';
  if (s.by === '') return 'placed long ago by a passing sailor'; // older than the server names
  const d = new Date(s.at);
  return `${s.by} · ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** The widest a pile ever gets (m from the axis): sites keep this much clear. */
export const CAIRN_R = 3.9;
export const CELL = 0.05,
  HALF = 8,
  GRID = Math.round((2 * HALF) / CELL),
  BIN = 0.5,
  BINS = Math.floor(HALF / BIN),
  SHAPES = 3;
const SALT = 0xca17,
  SLOPE = 1.5, // height a stone is worth trading for a metre nearer the axis: the pile's flank steepness
  HOLE = 5,
  TRIES = 10, // seeded landing candidates per stone
  RMAX = 3.5; // centres stay within this reach: a bigger pile grows taller, not wider

/** Stones in cairn-local coordinates (x, z across the ground, y up from it): centre, half extents (m), yaw/tilt (rad). */
export interface Stack {
  readonly id: string;
  readonly idSeed: number;
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  hx: Float32Array;
  hy: Float32Array;
  hz: Float32Array;
  yaw: Float32Array;
  pitch: Float32Array;
  roll: Float32Array;
  tone: Float32Array;
  shape: Uint8Array;
  /** Height of the pile's top surface per cell. */
  field: Float32Array;
  /** Highest point per radial bin of BIN metres (for the far silhouette). */
  profile: Float32Array;
  /** Top of the pile (m) and its reach from the axis (m). */
  height: number;
  radius: number;
  /** Index of the stone with the highest top. */
  apex: number;
}

export function createStack(id: string): Stack {
  return {
    id,
    idSeed: seedFromString(id),
    n: 0,
    x: new Float32Array(0),
    y: new Float32Array(0),
    z: new Float32Array(0),
    hx: new Float32Array(0),
    hy: new Float32Array(0),
    hz: new Float32Array(0),
    yaw: new Float32Array(0),
    pitch: new Float32Array(0),
    roll: new Float32Array(0),
    tone: new Float32Array(0),
    shape: new Uint8Array(0),
    field: new Float32Array(GRID * GRID),
    profile: new Float32Array(BINS),
    height: 0,
    radius: 0,
    apex: 0,
  };
}

const FLOATS = ['x', 'y', 'z', 'hx', 'hy', 'hz', 'yaw', 'pitch', 'roll', 'tone'] as const;
function reserve(s: Stack, cap: number): void {
  if (s.x.length >= cap) return;
  const c = Math.max(cap, s.x.length * 2, 64);
  for (const k of FLOATS) {
    const a = new Float32Array(c);
    a.set(s[k]);
    s[k] = a;
  }
  const sh = new Uint8Array(c);
  sh.set(s.shape);
  s.shape = sh;
}

const BOX = { i0: 0, i1: 0, j0: 0, j1: 0 };
/** The grid cells under a square of half-side `rad` around (px, pz), into BOX. */
function cellBox(px: number, pz: number, rad: number): void {
  const c = (v: number): number => Math.min(GRID - 1, Math.max(0, Math.floor((v + HALF) / CELL)));
  BOX.i0 = c(px - rad);
  BOX.i1 = c(px + rad);
  BOX.j0 = c(pz - rad);
  BOX.j1 = c(pz + rad);
}

/** Support height of the ellipse footprint at stone-local radius² q (the stone's lower surface). */
const bulge = (q: number, hy: number): number => hy * Math.sqrt(Math.max(0, 1 - q));

/** Resting centre height for a stone at (px, pz): the highest of (pile surface + the stone's own underside) over its footprint. */
function rest(s: Stack, px: number, pz: number, hx: number, hy: number, hz: number, cy: number, sy: number): number {
  const rad = Math.max(hx, hz);
  cellBox(px, pz, rad);
  const { i0, i1, j0, j1 } = BOX;
  let y = hy * 0.99;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const dx = -HALF + (i + 0.5) * CELL - px,
        dz = -HALF + (j + 0.5) * CELL - pz,
        u = (dx * cy + dz * sy) / hx,
        v = (dz * cy - dx * sy) / hz,
        q = u * u + v * v;
      if (q < 1) y = Math.max(y, s.field[j * GRID + i]! + bulge(q, hy));
    }
  return y + 0.012;
}

/** Pile surface height under (x, z). */
const under = (s: Stack, x: number, z: number): number =>
  s.field[Math.floor((z + HALF) / CELL) * GRID + Math.floor((x + HALF) / CELL)]!;

function place(s: Stack, i: number): void {
  const rng = mulberry32(hash3(s.idSeed, i, SALT)),
    r1 = rng(),
    r2 = rng(),
    r3 = rng(),
    r4 = rng(),
    r5 = rng(),
    r6 = rng(),
    r7 = rng(),
    r8 = rng();
  // the founding stone is the broad one; later stones shrink a little so a tall stack tapers
  const f = i === 0 ? 1.5 : 1.1 / Math.sqrt(Math.sqrt(1 + i / 2500)),
    hx = (0.19 + 0.14 * r1) * f,
    hz = (0.16 + 0.13 * r2) * f,
    hy = (0.07 + 0.06 * r3) * f * (i === 0 ? 1.2 : 1),
    yaw = r6 * TAU;
  sincos(r6, SC);
  const cy = SC.c,
    sy = SC.s,
    reach = Math.min(RMAX, 0.25 + 0.4 * cbrt(i));
  // the stone lands where the pile is lowest and nearest the axis: best of a few seeded candidates (an angle of repose)
  let px = 0,
    pz = 0,
    y = 0,
    best = Infinity;
  if (i === 0) y = rest(s, 0, 0, hx, hy, hz, cy, sy);
  else
    for (let k = 0; k < TRIES; k++) {
      sincos(rng(), SC);
      const d = reach * Math.sqrt(rng()),
        cx = SC.c * d,
        cz = SC.s * d,
        cyy = rest(s, cx, cz, hx, hy, hz, cy, sy),
        score = cyy + SLOPE * d + HOLE * (cyy - hy - under(s, cx, cz)); // a gap below the centre is a bridge: avoid
      if (score < best) {
        best = score;
        px = cx;
        pz = cz;
        y = cyy;
      }
    }
  const rho = Math.sqrt(px * px + pz * pz);
  reserve(s, i + 1);
  s.x[i] = px;
  s.y[i] = y;
  s.z[i] = pz;
  s.hx[i] = hx;
  s.hy[i] = hy;
  s.hz[i] = hz;
  s.yaw[i] = yaw;
  s.pitch[i] = (r7 - 0.5) * 0.2;
  s.roll[i] = (r8 - 0.5) * 0.2;
  s.tone[i] = r5;
  s.shape[i] = Math.min(SHAPES - 1, Math.floor(r4 * SHAPES));
  // raise the pile under the footprint
  const rad = Math.max(hx, hz);
  cellBox(px, pz, rad);
  const { i0, i1, j0, j1 } = BOX;
  for (let j = j0; j <= j1; j++)
    for (let k = i0; k <= i1; k++) {
      const cx = -HALF + (k + 0.5) * CELL,
        cz = -HALF + (j + 0.5) * CELL,
        dx = cx - px,
        dz = cz - pz,
        uu = (dx * cy + dz * sy) / hx,
        vv = (dz * cy - dx * sy) / hz,
        q = uu * uu + vv * vv;
      if (q >= 1) continue;
      const top = y + bulge(q, hy);
      if (top > s.field[j * GRID + k]!) s.field[j * GRID + k] = top;
      const b = Math.min(BINS - 1, Math.floor(Math.sqrt(cx * cx + cz * cz) / BIN));
      if (top > s.profile[b]!) s.profile[b] = top;
    }
  if (y + hy > s.height) {
    s.height = y + hy;
    s.apex = i;
  }
  s.radius = Math.max(s.radius, rho + rad);
  s.n = i + 1;
}

/** Solve stones up to `n` in total (a no-op when already there). Never moves a placed stone. */
export function growStack(s: Stack, n: number): void {
  reserve(s, n);
  for (let i = s.n; i < n; i++) place(s, i);
}
