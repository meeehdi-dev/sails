// PURE lighthouse + beacon placement and the rotating-beam visibility maths (no three): one lighthouse per city island, on the shore headland opposite the dock.
// Own RNG stream (SALT), so gen.ts / decor.ts / city.ts draws never change. Shared by city.ts (clear footprint), rendering and charting.
import { decorate, type Decor } from './decor.ts';
import { CELL, islandsInCell, type IslandData } from './gen.ts';
import { hash3, mulberry32, seedFromString } from './rng.ts';
import { SHORE, groundY, shoreScale } from './shore.ts';
import type { ThemeId } from './themes.ts';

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
  /** Colour temperature (K) of the white light: warm ~2700 to cool ~6000. */
  readonly kelvin: number;
  /** Seconds per turn of the lantern (it never stops). */
  readonly period: number;
  /** Beam azimuth (rad, atan2(z, x)) at world time 0. */
  readonly phase: number;
  /** Visible range (m): you must sail to it. */
  readonly range: number;
}

export const LIGHTHOUSE_R = 4;
export const LIGHTHOUSE_H = 24;
/** Keep the tower outside the landmark mound's foot (city.ts MOUND_FOOT = 13). */
const MOUND_CLEAR = 13,
  SALT = 0x11a7,
  BEACON_SALT = 0x11a8,
  TAU = Math.PI * 2;
/** Visible range (m) per lighthouse is seeded in this span. */
export const LIGHT_RANGE_MIN = 1300,
  LIGHT_RANGE_MAX = 1700,
  /** Half-width (rad) of the beam as seen by one viewer: the flash lasts about a second per sweep. */
  BEAM_SIGMA = 0.2;

const rngOf = (island: IslandData, seed: number, salt = SALT): (() => number) =>
  mulberry32(hash3(seedFromString(island.id), seed | 0, salt));

export const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Beam azimuth (rad, atan2(z, x)) at world time `t` (s); deterministic, so every player sees the same sweep. */
export const beamAzimuth = (b: Beacon, t: number): number =>
  b.phase + (TAU * (((t % b.period) + b.period) % b.period)) / b.period;

/** 0..1: how squarely the beam points at (x, z) at time `t`; `sigma` is the angular half-width (rad). */
export function beamGain(b: Beacon, t: number, x: number, z: number, sigma = BEAM_SIGMA): number {
  let d = Math.abs(beamAzimuth(b, t) - Math.atan2(z - b.z, x - b.x)) % TAU;
  if (d > Math.PI) d = TAU - d;
  const u = d / sigma;
  return Math.exp(-u * u);
}

/** 0..1: how strongly the light is seen from (x, z) at time `t`: the beam sweeping past, fading out towards `range`. */
export const lightSeen = (b: Beacon, t: number, x: number, z: number): number =>
  beamGain(b, t, x, z) * (1 - smooth(b.range * 0.75, b.range, Math.hypot(b.x - x, b.z - z)));

/** Approximate sRGB (0..1) of a black-body white at `k` Kelvin (Tanner Helland fit, 1000..6500 K). */
export function kelvinRgb(k: number): [number, number, number] {
  const t = Math.min(6500, Math.max(1000, k)) / 100,
    c = (v: number): number => Math.min(1, Math.max(0, v / 255));
  return [
    1,
    c(t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492)),
    c(t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307),
  ];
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
  const rng = rngOf(island, seed, BEACON_SALT);
  return {
    id: island.id,
    x: lh.x,
    y: lh.y + lh.height,
    z: lh.z,
    kelvin: Math.round(2700 + rng() * 3300),
    period: Math.round((10 + rng() * 10) * 2) / 2,
    phase: rng() * TAU,
    range: Math.round(LIGHT_RANGE_MIN + rng() * (LIGHT_RANGE_MAX - LIGHT_RANGE_MIN)),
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
