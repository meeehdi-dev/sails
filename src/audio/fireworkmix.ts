// PURE fireworks sound design: the profiles the owner can pick between (see demo/fireworks-lab) and the distance maths.
// No Web Audio here, so it is unit-tested. audio/fireworks.ts plays it.
import type { Burst } from '../world/festivelayout.ts';

/** Speed of sound (m/s): the boom arrives `distance / SOUND_MS` after the flash. */
export const SOUND_MS = 343;
/** Beyond this slant distance (m) a burst makes no sound. */
export const FIREWORK_RANGE = 1900;

export interface FireworkProfile {
  name: string;
  /** 'synth': noise + thump one-shots; 'slice': windows cut from the CC0 recording. */
  source: 'synth' | 'slice';
  /** Peak gain of a burst at 0 m before the distance falloff. */
  level: number;
  /** Boom: sub thump (Hz, share of the mix), noise body low-pass (Hz) and decay time constant (s). */
  thumpHz: number;
  thump: number;
  noiseHz: number;
  tau: number;
  /** Chance (0..1) a shell ends in a crackle tail, and its length (s). */
  crackle: number;
  crackleLen: number;
  /** Launch whistle gain (0 = none). */
  whistle: number;
  /** Distance low-pass: cutoff (Hz) at 0 m and the distance (m) over which it falls by e. */
  cutoffNear: number;
  cutoffScale: number;
  /** Feedback echo: delay (s), feedback (0..0.7), wet gain. */
  echoDelay: number;
  echoFb: number;
  echoWet: number;
  /** Reverb tail (convolver): length (s) and wet gain. */
  reverbSec: number;
  reverbWet: number;
}

export const PROFILES = {
  A: {
    name: 'Soft thumps + long echo',
    source: 'synth',
    level: 0.45,
    thumpHz: 62,
    thump: 0.9,
    noiseHz: 700,
    tau: 0.28,
    crackle: 0,
    crackleLen: 0,
    whistle: 0,
    cutoffNear: 3500,
    cutoffScale: 600,
    echoDelay: 0.62,
    echoFb: 0.5,
    echoWet: 0.45,
    reverbSec: 1.2,
    reverbWet: 0.15,
  },
  B: {
    name: 'Sliced recording + delay',
    source: 'slice',
    level: 0.5,
    thumpHz: 0,
    thump: 0,
    noiseHz: 0,
    tau: 0,
    crackle: 0,
    crackleLen: 0,
    whistle: 0,
    cutoffNear: 6000,
    cutoffScale: 800,
    echoDelay: 0.38,
    echoFb: 0.38,
    echoWet: 0.35,
    reverbSec: 0,
    reverbWet: 0,
  },
  C: {
    name: 'Synthesized with crackle tails',
    source: 'synth',
    level: 0.4,
    thumpHz: 75,
    thump: 0.6,
    noiseHz: 1600,
    tau: 0.2,
    crackle: 0.8,
    crackleLen: 2.2,
    whistle: 0.12,
    cutoffNear: 7000,
    cutoffScale: 700,
    echoDelay: 0.3,
    echoFb: 0.25,
    echoWet: 0.2,
    reverbSec: 1.6,
    reverbWet: 0.2,
  },
  D: {
    name: 'Distant muffled rumbles',
    source: 'synth',
    level: 0.5,
    thumpHz: 48,
    thump: 1,
    noiseHz: 380,
    tau: 0.55,
    crackle: 0.15,
    crackleLen: 1.5,
    whistle: 0,
    cutoffNear: 1400,
    cutoffScale: 900,
    echoDelay: 0.8,
    echoFb: 0.4,
    echoWet: 0.3,
    reverbSec: 2.6,
    reverbWet: 0.3,
  },
  E: {
    name: 'Best mix',
    source: 'synth',
    level: 0.42,
    thumpHz: 66,
    thump: 0.75,
    noiseHz: 1000,
    tau: 0.24,
    crackle: 0.4,
    crackleLen: 1.8,
    whistle: 0.07,
    cutoffNear: 4800,
    cutoffScale: 650,
    echoDelay: 0.46,
    echoFb: 0.36,
    echoWet: 0.3,
    reverbSec: 2,
    reverbWet: 0.22,
  },
} as const satisfies Record<string, FireworkProfile>;
export type ProfileId = keyof typeof PROFILES;

/** THE switch: which profile the game plays. Pick one in demo/fireworks-lab, then change this letter. */
export const FIREWORK_PROFILE: ProfileId = 'E';

/** Slant distance (m) from a listener at (lx, lz) (sea level) to a burst. */
export const burstDistance = (b: Burst, lx: number, lz: number): number => Math.hypot(b.x - lx, b.y, b.z - lz);
/** Seconds the sound lags the flash. */
export const burstDelay = (d: number): number => d / SOUND_MS;
/** Gain of a burst heard from d metres: 1/(1+d/200), fading to nothing at FIREWORK_RANGE. */
export const burstGain = (p: FireworkProfile, d: number): number => {
  const e = Math.min(1, Math.max(0, (FIREWORK_RANGE - d) / 400)); // last 400 m fade out
  return p.level * (1 / (1 + d / 200)) * e * e * (3 - 2 * e);
};
/** Low-pass cutoff (Hz) of a burst heard from d metres: the air eats the highs, never below 350 Hz. */
export const burstCutoff = (p: FireworkProfile, d: number): number =>
  Math.max(350, p.cutoffNear * Math.exp(-d / p.cutoffScale));

/** Per-burst pick from its deterministic key: variant 0..variants-1, pitch rate 0.92..1.08, crackle yes/no. */
export function burstPick(
  p: FireworkProfile,
  key: number,
  variants: number,
): { variant: number; rate: number; crackle: boolean } {
  return {
    variant: (key >>> 0) % variants,
    rate: 0.92 + (((key >>> 8) & 255) / 255) * 0.16,
    crackle: ((key >>> 16) & 255) / 256 < p.crackle,
  };
}
