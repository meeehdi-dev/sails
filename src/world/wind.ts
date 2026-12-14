// PURE shared wind: a slow function of time. Everything that cares about wind (boat, clouds, trails, audio) reads this.
import { hash3, mulberry32, smooth } from './rng.ts';

export interface Wind {
  /** Unit direction the wind blows toward, world x/z. */
  x: number;
  z: number;
  /** 0..1 */
  strength: number;
}

// Per-world parameters. Defaults are the legacy fixed wind (used by tests until a seed is set).
let base = 0.6;
let swingPhase = 0;
let strengthPhase = 1.3;
// Unseeded (tests): constant direction, no calms.
let seed = 0;
let seeded = false;

const REGIME_S = 600; // direction/calm decisions are made once per regime boundary
const MAX_OFF = 2.1; // rad, max direction offset from base (+-120 deg)
const VEER_S = 120; // seconds a direction change takes
const CALM_P = 0.33; // chance a boundary is a calm
const CALM_RAMP_S = 90;
const TAU = Math.PI * 2;

const h = (k: number, salt: number): number => hash3(seed, k, salt) / 4294967296;
const off = (k: number): number => (seeded ? (h(k, 1) * 2 - 1) * MAX_OFF : 0);
// Wrap an angle difference to [-pi, pi).
const shortestDelta = (d: number): number => ((((d + 3 * Math.PI) % TAU) + TAU) % TAU) - Math.PI;

/** Seed the wind: prevailing direction (uniform 0..2pi) plus phase offsets of the slow swing and strength. */
export function setWindSeed(s: number): void {
  seed = s;
  seeded = true;
  const r = mulberry32(hash3(s, 0x57494e44, 1));
  base = r() * Math.PI * 2;
  swingPhase = r() * Math.PI * 2;
  strengthPhase = r() * Math.PI * 2;
}

/** Prevailing (seeded, time-independent) wind angle in radians; the swell follows it. */
export const windBase = (): number => base;

/** Weather wind multiplier (0..1, only ever lowers the wind); windAt applies it so the boat, clouds, trails and audio agree. */
export const windWeather = { cap: 1 };

/** Calm envelope (0..1, 1 = no calm; excludes weather): the wind dies around some regime boundaries and returns from the new direction. */
export function windCalm(t: number): number {
  if (!seeded) return 1;
  const k = Math.round(t / REGIME_S);
  if (h(k, 2) >= CALM_P) return 1;
  const half = (120 + 180 * h(k, 3)) / 2;
  return smooth(half, half + CALM_RAMP_S, Math.abs(t - k * REGIME_S));
}

/** Fill `out` with the wind at simulation time `t` (seconds). */
export function windAt(t: number, out: Wind): Wind {
  const k = Math.round(t / REGIME_S);
  const u = t - k * REGIME_S;
  const prev = off(k - 1);
  const a =
    base +
    prev +
    shortestDelta(off(k) - prev) * smooth(-VEER_S / 2, VEER_S / 2, u) +
    0.3 * Math.sin(t * 0.02 + swingPhase);
  out.x = Math.cos(a);
  out.z = Math.sin(a);
  out.strength = (0.65 + 0.35 * Math.sin(t * 0.013 + strengthPhase)) * windCalm(t) * windWeather.cap;
  return out;
}

/** How much a boat heading `yaw` (forward = -sin, -cos in x/z) runs with the wind: 1 downwind, -1 upwind. */
export const alongWind = (yaw: number, w: Wind): number => -Math.sin(yaw) * w.x - Math.cos(yaw) * w.z;
