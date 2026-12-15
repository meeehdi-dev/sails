// PURE lightning (no three, no DOM): a function of world time, so every player sees the same strikes.
// Time is cut into BUCKET_S buckets; each may hold one strike: 2-4 return strokes, then a short afterglow.
import { hash3 } from '../world/rng.ts';
import { smoothstep } from './time.ts';

export const BUCKET_S = 24;
const SALT = 0x464c5348;
const CHANCE = 0.75,
  DIST_MIN = 600,
  DIST_MAX = 6000,
  STROKE_TAU = 0.06,
  GLOW = 0.3,
  GLOW_TAU = 0.5,
  HOLD_TAU = 0.2,
  END = 2.5,
  PIN_DIST = 1500,
  PIN_PERIOD = 8;

export interface Flash {
  /** 0..1 sky/horizon light. */
  level: number;
  /** 0..1 slow large-area light (once per strike, no multi-stroke flicker): sky glow, ambient boost. */
  glow: number;
  /** 0..1 bolt visibility (return strokes only; 0 beyond ~5 km). */
  bolt: number;
  /** Bearing (rad, atan(x, z)). */
  az: number;
  /** Distance (m); 0 when idle. */
  dist: number;
  /** 0..1 bolt shape seed. */
  shape: number;
  /** Strike id, constant through a strike (-1 when idle). */
  id: number;
}
export const makeFlash = (): Flash => ({ level: 0, glow: 0, bolt: 0, az: 0, dist: 0, shape: 0, id: -1 });

/** Debug (?debug&strike): a strike at 1.5 km every PIN_PERIOD s instead of the seeded ones. */
export const pin = { on: false };

const u01 = (seed: number, id: number, salt: number): number => hash3(seed, id, SALT ^ salt) / 4294967296;

/** Strike at `worldSec`; `thunder` (0..1, from the weather) scales the chance and the strength. Allocation-free. */
export function flashAt(worldSec: number, seed: number, thunder: number, out: Flash): Flash {
  out.level = out.glow = out.bolt = out.dist = out.shape = 0;
  out.id = -1;
  if (!(thunder > 0)) return out;
  const period = pin.on ? PIN_PERIOD : BUCKET_S,
    id = Math.floor(worldSec / period);
  if (!pin.on && u01(seed, id, 0) >= CHANCE * thunder) return out;
  // the whole strike (<= 0.45 + END s) fits inside its bucket
  const t = worldSec - (id * period + (pin.on ? 0.5 : u01(seed, id, 1) * (period - END - 1)));
  if (t < 0 || t > END) return out;
  const dist = pin.on ? PIN_DIST : DIST_MIN + u01(seed, id, 2) * (DIST_MAX - DIST_MIN);
  const n = 2 + Math.floor(u01(seed, id, 3) * 3);
  let env = 0,
    amp = 1,
    tk = 0;
  for (let k = 0; k < n; k++) {
    if (k > 0) {
      tk += 0.05 + 0.1 * u01(seed, id, 10 + k);
      amp *= 0.6 + 0.3 * u01(seed, id, 20 + k);
    }
    if (t >= tk) env = Math.max(env, amp * Math.exp(-(t - tk) / STROKE_TAU));
  }
  const peak = thunder * (0.25 + 0.75 * (1 - smoothstep(dist, 600, 4000)));
  out.level = peak * Math.max(env, GLOW * Math.exp(-t / GLOW_TAU));
  out.glow = peak * Math.max(Math.exp(-t / HOLD_TAU), GLOW * Math.exp(-t / GLOW_TAU)); // one pulse per strike (photosensitivity)
  out.bolt = env * (1 - smoothstep(dist, 3000, 5000));
  out.az = u01(seed, id, 4) * Math.PI * 2 - Math.PI;
  out.dist = dist;
  out.shape = u01(seed, id, 5);
  out.id = id;
  return out;
}
