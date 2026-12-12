// PURE shared wind: a slow function of time. Everything that cares about wind (boat, clouds, trails, audio) reads this.
import { hash3, mulberry32 } from './rng.ts';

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

/** Seed the wind: prevailing direction (uniform 0..2pi) plus phase offsets of the slow swing and strength. */
export function setWindSeed(seed: number): void {
  const r = mulberry32(hash3(seed, 0x57494e44, 1));
  base = r() * Math.PI * 2;
  swingPhase = r() * Math.PI * 2;
  strengthPhase = r() * Math.PI * 2;
}

/** Prevailing (seeded, time-independent) wind angle in radians; the swell follows it. */
export const windBase = (): number => base;

/** Weather wind multiplier (0..1, only ever lowers the wind); windAt applies it so the boat, clouds, trails and audio agree. */
export const windWeather = { cap: 1 };

/** Fill `out` with the wind at simulation time `t` (seconds). */
export function windAt(t: number, out: Wind): Wind {
  const a = base + 0.3 * Math.sin(t * 0.02 + swingPhase);
  out.x = Math.cos(a);
  out.z = Math.sin(a);
  out.strength = (0.65 + 0.35 * Math.sin(t * 0.013 + strengthPhase)) * windWeather.cap;
  return out;
}

/** How much a boat heading `yaw` (forward = -sin, -cos in x/z) runs with the wind: 1 downwind, -1 upwind. */
export const alongWind = (yaw: number, w: Wind): number => -Math.sin(yaw) * w.x - Math.cos(yaw) * w.z;
