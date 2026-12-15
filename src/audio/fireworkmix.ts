// PURE fireworks sound design: the game mix, the distance maths and the per-burst shell cluster.
// Sources: only fireworks/394174 (shell) and fireworks/750682 (crackle).
// No Web Audio here, so it is unit-tested. audio/fireworks.ts plays it.
import { mulberry32 } from '../world/rng.ts';
import type { Burst } from '../world/festivelayout.ts';

/** Speed of sound (m/s): the boom arrives `distance / SOUND_MS` after the flash. */
export const SOUND_MS = 343;
/** Beyond this slant distance (m) a burst makes no sound. */
export const FIREWORK_RANGE = 1900;

/** The game mix: distance processing and the shared echo + reverb bus (built once by audio/fireworks.ts). */
export const MIX = {
  /** Peak gain of a burst within refDist, before the distance falloff. */
  level: 2.0,
  /** Distance (m) inside which a burst is not louder (about the burst altitude). */
  refDist: 200,
  /** Shell sample gain: the recording is ~-33.6 LUFS vs the crackle's -21.2 (≈+12 dB at 4). */
  shellGain: 4,
  /** Distance low-pass: cutoff (Hz) at 0 m and the distance (m) over which it falls by e. */
  cutoffNear: 12000,
  cutoffScale: 600,
  /** Feedback echo: delay (s), feedback (0..0.7), wet gain, low-pass cutoff (Hz) of the repeats. */
  echoDelay: 0.46,
  echoFb: 0.06,
  echoWet: 0.12,
  echoCutoff: 2200,
  /** Reverb tail (convolver): length (s) and wet gain. */
  reverbSec: 2,
  reverbWet: 0.22,
  /** Shells per burst: chance of a single shell, else 2..MAX_SHELLS staggered over SPAN_MIN..SPAN_MAX seconds. */
  singleChance: 0.55,
  maxShells: 5,
  spanMin: 0.1,
  spanMax: 0.8,
  /** Per-shell pitch (playback rate) and level ranges. */
  rateMin: 0.85,
  rateMax: 1.15,
  gainMin: 0.55,
  /** Chance a burst ends in a crackle tail, its delay after the last shell (s), pitch range and level. */
  crackleChance: 0.4,
  crackleAfter: [0.25, 0.6],
  crackleLevel: 0.5,
} as const;

/** Slant distance (m) from a listener at (lx, lz) (sea level) to a burst. */
export const burstDistance = (b: Burst, lx: number, lz: number): number => Math.hypot(b.x - lx, b.y, b.z - lz);
/** Seconds the sound lags the flash. */
export const burstDelay = (d: number): number => d / SOUND_MS;
/** Gain of a burst heard from d metres: flat to refDist then refDist/d, fading to nothing at FIREWORK_RANGE. */
export const burstGain = (d: number): number => {
  const e = Math.min(1, Math.max(0, (FIREWORK_RANGE - d) / 400)); // last 400 m fade out
  return MIX.level * Math.min(1, MIX.refDist / d) * e * e * (3 - 2 * e);
};
/** Low-pass cutoff (Hz) of a burst heard from d metres: the air eats the highs, never below 350 Hz. */
export const burstCutoff = (d: number): number => Math.max(350, MIX.cutoffNear * Math.exp(-d / MIX.cutoffScale));

/** One shell of a burst: start offset (s) after the burst, playback rate (pitch) and level (0..1). */
export interface Shell {
  dt: number;
  rate: number;
  gain: number;
}
export const newShell = (): Shell => ({ dt: 0, rate: 1, gain: 1 });
export interface BurstPick {
  /** Shells written to `shells[0..n)`. */
  n: number;
  /** Crackle tail: `crackleAt` (s after the burst) when `crackle`. */
  crackle: boolean;
  crackleAt: number;
  crackleRate: number;
}
export const MAX_SHELLS = MIX.maxShells;

/**
 * Per-burst cluster from its deterministic key (same key, same sound). Fills `shells` (length >= MAX_SHELLS) and returns the pick;
 * allocation-free apart from the returned small object.
 */
export function burstPick(key: number, shells: Shell[]): BurstPick {
  const r = mulberry32(key);
  const m = MIX,
    n = r() < m.singleChance ? 1 : 2 + Math.min(m.maxShells - 2, Math.floor(r() * (m.maxShells - 1))),
    span = m.spanMin + r() * (m.spanMax - m.spanMin);
  for (let i = 0; i < n; i++) {
    const sh = shells[i]!;
    sh.dt = i === 0 ? 0 : i === n - 1 ? span : Math.min(span, (span * (i + (r() - 0.5) * 0.6)) / (n - 1));
    sh.rate = m.rateMin + r() * (m.rateMax - m.rateMin);
    sh.gain = (m.gainMin + r() * (1 - m.gainMin)) * (n > 1 ? 0.75 : 1);
  }
  const crackle = r() < m.crackleChance;
  return {
    n,
    crackle,
    crackleAt: shells[n - 1]!.dt + m.crackleAfter[0] + r() * (m.crackleAfter[1] - m.crackleAfter[0]),
    crackleRate: 0.9 + r() * 0.2,
  };
}
