/** Pure ambience mixing: curves, one-shot triggers with cooldowns, quiet-moment scheduler. No Web Audio, no three. */
const clamp = (v: number, a: number, b: number): number => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : a);
const smooth = (e0: number, e1: number, x: number): number => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

export interface Pair { a: number; b: number }

/** Equal-power crossfade on t (0 -> a, 1 -> b): a² + b² = 1. */
export function crossfade(t: number, out: Pair): Pair {
  const x = clamp(t, 0, 1) * Math.PI / 2;
  out.a = Math.cos(x); out.b = Math.sin(x);
  return out;
}

export const SHORE_FULL = 15, SHORE_END = 150;
/** Shore-wave gain by distance from the sand: 1 up to 15 m, smoothly 0 at 150 m. */
export const shoreGain = (dist: number): number => 1 - smooth(SHORE_FULL, SHORE_END, dist);

export const LIFE_START = 120, LIFE_FULL = 30;
/** Birds/cicadas gain: fades in from 120 m (full at 30 m), only on islands with trees. */
export const lifeGain = (dist: number, hasTrees: boolean): number => (hasTrees ? smooth(LIFE_START, LIFE_FULL, dist) : 0);

export const QUIET_DB = -4;
export const QUIET_GAIN = 10 ** (QUIET_DB / 20);

// --- one-shot triggers ---------------------------------------------------------------------------

export interface TriggerInput { rollV: number; yawRate: number; sailPhi: number; belly: number; speed: number; pitchV: number }
export interface TriggerOut { rope: boolean; flap: boolean; small: boolean; big: boolean; /** 0..1 slam strength */ level: number }
export const makeTriggerOut = (): TriggerOut => ({ rope: false, flap: false, small: false, big: false, level: 0 });

export const T = {
  ropeRollAcc: 0.8, ropeYawAcc: 0.25, ropeCd: [7, 16],
  flapSailRate: 0.6, flapCd: [12, 25], luffSpeed: 1, luffBelly: 0.2, luffPerSec: 0.05,
  slamPitchV: 0.3, slamSpeed: 1.5, smallCd: 3.5,
  bigPitchV: 0.42, bigSpeed: 4, bigCd: 10,
} as const;

export interface Triggers { step(dt: number, s: TriggerInput, quiet: boolean, out: TriggerOut): TriggerOut }

/** Calibrated on the boat physics (roll accel p99 ~1, yaw accel p99 ~0.4, sail rate p99 ~1, bow-down pitchV p1 ~ -0.45 at full speed). */
export function createTriggers(rng: () => number): Triggers {
  let pRoll = 0, pYaw = 0, pSail = 0, init = false;
  let rope = 3, flap = 6, small = 0, big = 0; // seconds until each may fire again
  const cd = (r: readonly number[]): number => r[0]! + rng() * (r[1]! - r[0]!);
  return {
    step(dt, s, quiet, out) {
      out.rope = out.flap = out.small = out.big = false; out.level = 0;
      if (!(dt > 0)) return out;
      const rollAcc = init ? Math.abs(s.rollV - pRoll) / dt : 0;
      const yawAcc = init ? Math.abs(s.yawRate - pYaw) / dt : 0;
      const sailRate = init ? Math.abs(s.sailPhi - pSail) / dt : 0;
      pRoll = s.rollV; pYaw = s.yawRate; pSail = s.sailPhi; init = true;
      rope -= dt; flap -= dt; small -= dt; big -= dt;
      if (quiet) return out;
      if (rope <= 0 && (rollAcc > T.ropeRollAcc || yawAcc > T.ropeYawAcc)) { out.rope = true; rope = cd(T.ropeCd); }
      const luff = Math.abs(s.speed) < T.luffSpeed && Math.abs(s.belly) < T.luffBelly && rng() < T.luffPerSec * dt;
      if (flap <= 0 && (sailRate > T.flapSailRate || luff)) { out.flap = true; flap = cd(T.flapCd); }
      const slam = -s.pitchV, sp = Math.abs(s.speed);
      if (big <= 0 && slam > T.bigPitchV && sp > T.bigSpeed) {
        out.big = true; big = T.bigCd; small = T.bigCd;
        out.level = clamp((slam - T.bigPitchV) / 0.2 + 0.6, 0, 1);
      } else if (small <= 0 && slam > T.slamPitchV && sp > T.slamSpeed) {
        out.small = true; small = T.smallCd;
        out.level = clamp((slam - T.slamPitchV) / 0.15, 0, 1) * clamp(sp / 5, 0.3, 1);
      }
      return out;
    },
  };
}

// --- quiet moments -------------------------------------------------------------------------------

export const QUIET_EVERY: readonly [number, number] = [240, 540];
export const QUIET_LEN: readonly [number, number] = [40, 90];

export interface Quiet { update(dt: number): boolean; readonly quiet: boolean }

/** Every 4-9 min a 40-90 s window of quiet (clock = sum of dt, i.e. only while playing). */
export function createQuiet(rng: () => number): Quiet {
  const between = (r: readonly [number, number]): number => r[0] + rng() * (r[1] - r[0]);
  let t = between(QUIET_EVERY), quiet = false;
  return {
    get quiet() { return quiet; },
    update(dt) {
      t -= dt;
      if (t <= 0) { quiet = !quiet; t = between(quiet ? QUIET_LEN : QUIET_EVERY); }
      return quiet;
    },
  };
}
