// PURE lantern drift (no three): where a released lantern is at world time `worldSec`, in closed form, so every client agrees.
// It drifts away from the dock along its release heading (levelling off at ~320-480 m), with a slow seeded wander, never meets an
// island (see Fit), and lasts 7 days (fading over the last hours).
import { WORLD_EPOCH_MS, DAY_REAL_S } from '../world/clock.ts';
import { islandsNear, type IslandData } from '../world/gen.ts';
import { SHORE, shoreScale } from '../world/shore.ts';
import { hash3 } from '../world/rng.ts';
import { WORLD_SEED } from '../world/state.ts';

export interface LanternParams {
  id: string;
  /** Release point (world metres) and the dock heading: direction (sin h, cos h), away from the island. */
  x: number;
  z: number;
  heading: number;
  /** World-clock milliseconds (WORLD_EPOCH_MS + worldSec * 1000). */
  releasedAtMs: number;
  /** Integer: every random choice of the drift comes from it. */
  seed: number;
}
export interface LanternPos {
  x: number;
  z: number;
  /** 0 before release and after expiry, 1 in mid life. */
  fade: number;
}

export const LANTERN_LIFE_S = 7 * 86400;
const FADE_IN_S = 6,
  FADE_OUT_S = 6 * 3600,
  TAU_S = 2400, // the drift covers 63% of its range in 40 minutes
  SALT = 0x1a47,
  TWO_PI = Math.PI * 2;

/** The night a world time belongs to (18:00 to 06:00 share one id), for "1 lantern per in-game night". */
export const nightOf = (worldSec: number): number => Math.floor(worldSec / DAY_REAL_S + 0.25);

const rnd = (seed: number, k: number): number => hash3(seed, k, SALT) / 4294967296;
const wob = (t: number, period: number, phase: number): number =>
  Math.sin((t / period) * TWO_PI + phase) - Math.sin(phase);

const WANDER_FWD = 64, // |forward wander| <= 2 * (20 + 12) m, |sideways| <= 2 * (38 + 22) m, both ramped in over the first 100 m
  WANDER_SIDE = 120,
  CLEAR = 14,
  SCALES = [1, 0.85, 0.7, 0.55, 0.4, 0.3, 0.2, 0.12, 0.06, 0] as const,
  WANDERS = [1, 0.5, 0.2, 0] as const;
const ramp = (a: number): number => {
  const t = Math.min(1, a / 100);
  return t * t * (3 - 2 * t);
};

// Island clearance, decided ONCE per lantern from its params: the whole drift (heading drift plus the wander envelope) is
// scaled by the largest k in SCALES that keeps every sampled point of the envelope clear of every island's waterline.
// k is constant in time, so the path is smooth (never pushed or teleported) and every client agrees.
interface Fit {
  x: number;
  z: number;
  heading: number;
  seed: number;
  /** Distance scale, then wander scale: both constant in time. */
  k: number;
  w: number;
}
const fits = new Map<string, Fit>(),
  FIT_CAP = 4096,
  near: IslandData[] = [];
let fitSeed = NaN;

function fitScale(p: LanternParams, worldSeed: number, dx: number, dz: number, reach: number): [number, number] {
  islandsNear(p.x, p.z, reach + WANDER_SIDE + 100, worldSeed, near);
  // required clearance per island: the standard margin, less where the release point already starts closer (a dock tip)
  const req = new Float64Array(near.length);
  for (let i = 0; i < near.length; i++) {
    const o = near[i]!,
      d0 = Math.hypot(p.x - o.x, p.z - o.z) - SHORE * o.r * shoreScale(o.x, o.z, Math.atan2(p.z - o.z, p.x - o.x));
    req[i] = Math.min(CLEAR, d0 - 1); // negative: already inside the margin, so only keep from going deeper
  }
  const clear = (x: number, z: number): boolean => {
    for (let i = 0; i < near.length; i++) {
      const o = near[i]!;
      if (Math.hypot(x - o.x, z - o.z) < SHORE * o.r * shoreScale(o.x, o.z, Math.atan2(z - o.z, x - o.x)) + req[i]!)
        return false;
    }
    return true;
  };
  for (const k of SCALES)
    for (const w of WANDERS) {
      let ok = true;
      for (let a = 0; ok && a <= reach; a += 10) {
        const r = ramp(a) * w;
        for (let f = -1; ok && f <= 1; f++)
          for (let sd = -3; sd <= 3; sd++) {
            const F = (a + f * WANDER_FWD * r) * k,
              S = ((sd * WANDER_SIDE) / 3) * r * k;
            if (!clear(p.x + dx * F + dz * S, p.z + dz * F - dx * S)) {
              ok = false;
              break;
            }
          }
      }
      if (ok) return [k, w];
    }
  return [0, 0];
}

function scaleOf(p: LanternParams, worldSeed: number, dx: number, dz: number, reach: number): Fit {
  if (worldSeed !== fitSeed) {
    fits.clear();
    fitSeed = worldSeed;
  }
  let f = fits.get(p.id);
  if (!f || f.x !== p.x || f.z !== p.z || f.heading !== p.heading || f.seed !== p.seed) {
    if (fits.size >= FIT_CAP) fits.delete(fits.keys().next().value as string); // oldest first
    const [k, w] = fitScale(p, worldSeed, dx, dz, reach);
    f = { x: p.x, z: p.z, heading: p.heading, seed: p.seed, k, w };
    fits.set(p.id, f);
  }
  return f;
}

export function lanternPos(p: LanternParams, worldSec: number, out: LanternPos, worldSeed = WORLD_SEED): LanternPos {
  const age = worldSec - (p.releasedAtMs - WORLD_EPOCH_MS) / 1000;
  out.x = p.x;
  out.z = p.z;
  out.fade = 0;
  if (age < 0 || age >= LANTERN_LIFE_S) return out;
  out.fade = Math.min(1, age / FADE_IN_S, (LANTERN_LIFE_S - age) / FADE_OUT_S);

  const h = p.heading + (rnd(p.seed, 0) - 0.5) * 1.2,
    dx = Math.sin(h),
    dz = Math.cos(h),
    reach = 320 + 160 * rnd(p.seed, 1),
    along = reach * (1 - Math.exp(-age / TAU_S)),
    fit = scaleOf(p, worldSeed, dx, dz, reach),
    r = ramp(along) * fit.w,
    k = fit.k;
  // two slow sines per axis (each starts at 0 and stays within 2 x amplitude): a lazy sideways and back-and-forth sway
  const side =
      38 * wob(age, 4000 + 5000 * rnd(p.seed, 2), TWO_PI * rnd(p.seed, 3)) +
      22 * wob(age, 1800 + 1700 * rnd(p.seed, 4), TWO_PI * rnd(p.seed, 5)),
    fwd =
      20 * wob(age, 3000 + 4000 * rnd(p.seed, 6), TWO_PI * rnd(p.seed, 7)) +
      12 * wob(age, 1500 + 1500 * rnd(p.seed, 8), TWO_PI * rnd(p.seed, 9));
  const F = (along + fwd * r) * k,
    S = side * r * k;
  out.x = p.x + dx * F + dz * S;
  out.z = p.z + dz * F - dx * S;
  return out;
}
