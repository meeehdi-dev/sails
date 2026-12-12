// PURE lighthouse + beacon placement (no three): one lighthouse per city island, on the shore headland opposite the dock.
// Own RNG stream (SALT), so gen.ts / decor.ts / city.ts draws never change. Shared by city.ts (clear footprint), rendering and charting.
import { decorate, type Decor } from './decor.ts';
import { CELL, islandsInCell, type IslandData } from './gen.ts';
import { hash3, mulberry32, seedFromString } from './rng.ts';
import { SHORE, groundY, shoreScale } from './shore.ts';
import type { ThemeId } from './themes.ts';

export type LightKind = 'Fl' | 'Fl(2)' | 'Fl(3)' | 'Oc' | 'Iso' | 'LFl' | 'Q';
export type LightColor = 'white' | 'red' | 'green';

/** Light characteristic: repeats every `period` s; `on` is flat [start, end, ...] seconds within the period, sorted. */
export interface Characteristic {
  kind: LightKind;
  color: LightColor;
  period: number;
  /** Seconds added to world time so neighbouring lights are not in step. */
  phase: number;
  on: readonly number[];
}
export interface Lighthouse {
  /** Tower base (ground height y). */
  x: number;
  y: number;
  z: number;
  /** Footprint radius (m): buildings keep clear of it. */
  radius: number;
  /** Tower height (m), base to lamp. */
  height: number;
}
export interface Beacon {
  /** Island id. */
  readonly id: string;
  /** Lamp position (y = ground + tower height). */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly char: Characteristic;
  /** Visible range (m). */
  readonly range: number;
}

export const LIGHTHOUSE_R = 4;
export const LIGHTHOUSE_H = 24;
/** Keep the tower outside the landmark mound's foot (city.ts MOUND_FOOT = 13). */
const MOUND_CLEAR = 13,
  SALT = 0x11a7,
  BEACON_SALT = 0x11a8,
  RANGE_WHITE = 5000,
  RANGE_COLOR = 3500;

const rngOf = (island: IslandData, seed: number, salt = SALT): (() => number) =>
  mulberry32(hash3(seedFromString(island.id), seed | 0, salt));

const KINDS: readonly LightKind[] = ['Fl', 'Fl(2)', 'Fl(3)', 'Oc', 'Iso', 'LFl', 'Q'];

/** Flashes of `len` s every `step` s, from 0. */
function flashes(n: number, len: number, step: number): number[] {
  const on: number[] = [];
  for (let i = 0; i < n; i++) on.push(i * step, i * step + len);
  return on;
}

function characteristic(rng: () => number): Characteristic {
  const kind = KINDS[Math.floor(rng() * KINDS.length)]!;
  const u = rng(),
    color: LightColor = u < 0.7 ? 'white' : u < 0.85 ? 'red' : 'green';
  const period =
    Math.round(
      (kind === 'Q'
        ? 4 + rng() * 2
        : kind === 'Fl(3)'
          ? 12 + rng() * 3
          : kind === 'Fl(2)'
            ? 6 + rng() * 6
            : 4 + rng() * 8) * 2,
    ) / 2;
  const phase = rng() * period;
  let on: number[];
  switch (kind) {
    case 'Fl': // one short flash
      on = flashes(1, 0.6, 1);
      break;
    case 'Fl(2)':
      on = flashes(2, 0.6, 2);
      break;
    case 'Fl(3)':
      on = flashes(3, 0.6, 2);
      break;
    case 'Oc': // steady, with one short eclipse at the end
      on = [0, period - 1.5];
      break;
    case 'Iso': // equal light and dark
      on = [0, period / 2];
      break;
    case 'LFl': // one long flash
      on = flashes(1, 2.5, 1);
      break;
    case 'Q': // stylized (real Q is continuous 50-60 fpm): a quick burst per period
      on = flashes(4, 0.25, 0.6);
      break;
  }
  return { kind, color, period, phase, on };
}

/** Is the light on at world time `t` (s)? */
export function lightAt(c: Characteristic, t: number): boolean {
  const u = (((t + c.phase) % c.period) + c.period) % c.period;
  for (let i = 0; i < c.on.length; i += 2) if (u >= c.on[i]! && u < c.on[i + 1]!) return true;
  return false;
}

/** The island's lighthouse, or null for plain islands. Opposite the dock, on the most protruding nearby headland. */
export function lighthouseOf(
  island: IslandData,
  seed: number,
  decor: Decor = decorate(island, seed),
): Lighthouse | null {
  if (!island.city || !decor.dock) return null;
  const { x: cx, z: cz, r } = island;
  const rng = rngOf(island, seed);
  const opp = Math.atan2(decor.dock.z - cz, decor.dock.x - cx) + Math.PI + (rng() - 0.5) * 0.4;
  // candidate bearings within +-0.5 rad of opposite, most protruding first; walk each in from the waterline to the first dry, clear spot
  const ks = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
  const sc = ks.map((k) => shoreScale(cx, cz, opp + k * 0.1));
  ks.sort((p, q) => sc[ks.indexOf(q)]! - sc[ks.indexOf(p)]!);
  const R = r * SHORE;
  for (const k of ks) {
    const a = opp + k * 0.1,
      cos = Math.cos(a),
      sin = Math.sin(a);
    for (let d = R * shoreScale(cx, cz, a) - 4; d > R * 0.4; d -= 2) {
      const x = cx + cos * d,
        z = cz + sin * d,
        y = groundY(cx, cz, r, x, z);
      if (y < 0.6 || d < LIGHTHOUSE_R + MOUND_CLEAR) continue;
      if (decor.palms.some((q) => Math.hypot(q.x - x, q.z - z) < LIGHTHOUSE_R + 1)) continue;
      if (decor.cliff && Math.hypot(decor.cliff.x - x, decor.cliff.z - z) < 9 * decor.cliff.scale + LIGHTHOUSE_R)
        continue;
      return { x, y, z, radius: LIGHTHOUSE_R, height: LIGHTHOUSE_H };
    }
  }
  return null;
}

/** The lamp of the island's lighthouse, or null for plain islands. */
export function beaconOf(island: IslandData, seed: number, decor?: Decor, force: ThemeId | null = null): Beacon | null {
  decor ??= decorate(island, seed, force);
  const lh = lighthouseOf(island, seed, decor);
  if (!lh) return null;
  const char = characteristic(rngOf(island, seed, BEACON_SALT));
  return {
    id: island.id,
    x: lh.x,
    y: lh.y + lh.height,
    z: lh.z,
    char,
    range: char.color === 'white' ? RANGE_WHITE : RANGE_COLOR,
  };
}

// per-cell memo: lighthousesNear runs on cell change and must not redo island generation
const EMPTY: readonly Beacon[] = [];
const memo = new Map<number, readonly Beacon[]>();
let memoSeed = NaN,
  memoForce: ThemeId | null = null;
const MEMO_MAX = 2048;

function cellBeacons(cx: number, cz: number, seed: number, force: ThemeId | null): readonly Beacon[] {
  if (seed !== memoSeed || force !== memoForce || memo.size > MEMO_MAX) {
    memo.clear();
    memoSeed = seed;
    memoForce = force;
  }
  const key = (cx + 32768) * 65536 + (cz + 32768);
  let v = memo.get(key);
  if (!v) {
    const list: Beacon[] = [];
    for (const i of islandsInCell(cx, cz, seed)) {
      const b = beaconOf(i, seed, decorate(i, seed, force), force);
      if (b) list.push(b);
    }
    v = list.length ? list : EMPTY;
    memo.set(key, v);
  }
  return v;
}

/** Fill `out` (cleared first) with beacons within `radius` of (x, z). Allocation-free once the cells are memoised. */
export function lighthousesNear(
  x: number,
  z: number,
  radius: number,
  seed: number,
  out: Beacon[],
  force: ThemeId | null = null,
): Beacon[] {
  out.length = 0;
  const x0 = Math.floor((x - radius) / CELL),
    x1 = Math.floor((x + radius) / CELL),
    z0 = Math.floor((z - radius) / CELL),
    z1 = Math.floor((z + radius) / CELL);
  for (let cz = z0; cz <= z1; cz++)
    for (let cx = x0; cx <= x1; cx++) {
      const list = cellBeacons(cx, cz, seed, force);
      for (let i = 0; i < list.length; i++) {
        const b = list[i]!;
        if (Math.hypot(b.x - x, b.z - z) <= radius) out.push(b);
      }
    }
  return out;
}
