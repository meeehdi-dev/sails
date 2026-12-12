// PURE distant lightning (no three, no DOM): a function of world time, so every player sees the same flashes.
// Time is cut into BUCKET_S buckets; each may hold one slow, faint flash (a quick rise, a long fall, a faint second pulse).
import { hash3 } from '../world/rng.ts';

export const BUCKET_S = 34;
const SALT = 0x464c5348;
const RISE = 0.35,
  FALL = 1.9,
  MAX = 0.4;

export interface Flash {
  /** 0..1 horizon glow (already faint). */
  level: number;
  /** Bearing of the flash (rad). */
  az: number;
}
export const makeFlash = (): Flash => ({ level: 0, az: 0 });

/** Flash at `worldSec`; `thunder` (0..1, from the weather) scales the chance and the strength. Allocation-free. */
export function flashAt(worldSec: number, seed: number, thunder: number, out: Flash): Flash {
  out.level = 0;
  const b = Math.floor(worldSec / BUCKET_S);
  // this bucket's flash may still be fading from the previous one, so look back one bucket
  for (let k = 0; k < 2; k++) {
    const id = b - k,
      h = hash3(seed, id, SALT) / 4294967296;
    if (h >= thunder * 0.8) continue;
    const t = worldSec - (id * BUCKET_S + (hash3(seed, id, SALT ^ 1) / 4294967296) * (BUCKET_S - 6)),
      u = t < 0 ? 0 : t < RISE ? t / RISE : Math.exp(-(t - RISE) / (FALL * 0.5)),
      second = t > 0.9 ? Math.exp(-(((t - 1.15) / 0.3) ** 2)) * 0.5 : 0,
      lvl = Math.min(1, u + second) * MAX * thunder * (t > 6 ? 0 : 1);
    if (lvl > out.level) {
      out.level = lvl;
      out.az = (hash3(seed, id, SALT ^ 2) / 4294967296) * Math.PI * 2 - Math.PI;
    }
  }
  return out;
}
