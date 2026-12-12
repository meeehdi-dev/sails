// PURE (no three): stork flocks circling islands, and the escort that occasionally visits the boat. Sites are a function of (island, seed) only.
import type { IslandData } from '../world/gen.ts';
import { hash3, mulberry32 } from '../world/rng.ts';
import { SHORE } from '../world/shore.ts';
import type { Quality } from '../settings.ts';

export interface FlockSite {
  x: number;
  z: number;
  /** Bird count 3..9 (clamp with FLOCK_CAPS[quality].birds at use time). */
  count: number;
  /** Orbit radius (m). */
  radius: number;
  /** Orbit altitude (m). */
  altitude: number;
  /** Orbit direction: +1 or -1. */
  dir: 1 | -1;
  /** Start angle (0..1 of a turn). */
  phase: number;
}

const SALT = 0x57c4;
/** Share of islands that get a flock. */
const FLOCK_CHANCE = 0.7;

export function flockSite(island: IslandData, seed: number): FlockSite | null {
  const { x, z, r } = island;
  const rng = mulberry32(hash3(hash3(Math.round(x * 4), Math.round(z * 4), SALT), seed | 0, SALT));
  if (rng() >= FLOCK_CHANCE) return null;
  const rr = (a: number, b: number): number => a + rng() * (b - a);
  return {
    x,
    z,
    count: 3 + Math.floor(rng() * 7),
    radius: r * SHORE + rr(10, 25),
    altitude: rr(18, 30),
    dir: rng() < 0.5 ? 1 : -1,
    phase: rng(),
  };
}

export const FLOCK_CAPS: Record<Quality, { flocks: number; birds: [number, number]; escort: [number, number] }> = {
  low: { flocks: 2, birds: [3, 5], escort: [2, 3] },
  medium: { flocks: 4, birds: [4, 7], escort: [3, 4] },
  high: { flocks: 6, birds: [5, 9], escort: [4, 5] },
};
/** Birds in a bottle's ring (its own budget, outside FLOCK_CAPS). */
export const RING_BIRDS = 7;
/** Pool capacity: every bird of the biggest tier, its escort and a bottle's ring. */
export const FLOCK_POOL = FLOCK_CAPS.high.flocks * FLOCK_CAPS.high.birds[1] + FLOCK_CAPS.high.escort[1] + RING_BIRDS;

export type EscortPhase = 'away' | 'join' | 'follow' | 'leave';

/** 'join' lasts this long (s); the driver can ease birds toward the boat over it (it needs no arrival callback). */
export const JOIN_TIME = 14;
export const LEAVE_TIME = 10;

export interface Escort {
  /** Advance by dt seconds. Gap timer only runs in daylight; night during a visit sends the birds off at once. */
  step(dt: number, day: boolean): EscortPhase;
  /** Debug: start a visit right now. */
  force(): void;
}

/** away (gap 60..120 s, first one `firstGap`, default 15..30 s) -> join (JOIN_TIME) -> follow (35..70 s) -> leave (LEAVE_TIME) -> away. */
export function createEscort(rng: () => number, firstGap?: number): Escort {
  const gap = (): number => 60 + rng() * 60;
  let phase: EscortPhase = 'away';
  let t = firstGap ?? 15 + rng() * 15;
  const go = (p: EscortPhase, d: number): EscortPhase => ((phase = p), (t = d), p);
  return {
    step(dt, day) {
      if (phase === 'away') {
        if (!day) return phase;
        t -= dt;
        return t <= 0 ? go('join', JOIN_TIME) : phase;
      }
      if (!day && phase !== 'leave') return go('leave', LEAVE_TIME);
      t -= dt;
      if (t > 0) return phase;
      if (phase === 'join') return go('follow', 35 + rng() * 35);
      if (phase === 'follow') return go('leave', LEAVE_TIME);
      return go('away', gap());
    },
    force() {
      go('join', JOIN_TIME);
    },
  };
}
