/** Pure ambience mixing: curves, one-shot triggers with cooldowns, quiet-moment scheduler. No Web Audio, no three. */
const clamp = (v: number, a: number, b: number): number => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : a);
const smooth = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface Pair {
  a: number;
  b: number;
}

/** Equal-power crossfade on t (0 -> a, 1 -> b): a² + b² = 1. */
export function crossfade(t: number, out: Pair): Pair {
  const x = (clamp(t, 0, 1) * Math.PI) / 2;
  out.a = Math.cos(x);
  out.b = Math.sin(x);
  return out;
}

export const SHORE_FULL = 10,
  SHORE_END = 90;
/** Shore-wave gain by distance from the sand: 1 up to 10 m, smoothly 0 at 90 m. */
export const shoreGain = (dist: number): number => 1 - smooth(SHORE_FULL, SHORE_END, dist);

export const BEACH_FULL = 15,
  BEACH_END = 110;
/** Beach-loop (sea and night beach recordings) gain by distance from the sand: 1 up to 15 m, smoothly 0 at 110 m. */
export const beachGain = (dist: number): number => 1 - smooth(BEACH_FULL, BEACH_END, dist);

export const LIFE_START = 70,
  LIFE_FULL = 20;
/** Birds/cicadas gain: fades in from 70 m (full at 20 m), only on islands with trees. */
export const lifeGain = (dist: number, hasTrees: boolean): number =>
  hasTrees ? smooth(LIFE_START, LIFE_FULL, dist) : 0;

export const QUIET_DB = -4;
export const QUIET_GAIN = 10 ** (QUIET_DB / 20);

// --- one-shot triggers ---------------------------------------------------------------------------

export interface TriggerInput {
  rollV: number;
  yawRate: number;
  sailPhi: number;
  belly: number;
  speed: number;
  pitchV: number;
}
export interface TriggerOut {
  rope: boolean;
  flap: boolean;
  small: boolean;
  big: boolean;
  /** 0..1 slam strength */ level: number;
}
export const makeTriggerOut = (): TriggerOut => ({ rope: false, flap: false, small: false, big: false, level: 0 });

export const T = {
  ropeRollAcc: 0.8,
  ropeYawAcc: 0.25,
  ropeCd: [7, 16],
  ropeMovingScale: 0.6,
  ropeSpeedRef: 7,
  flapSailRate: 0.6,
  flapCd: [5, 10],
  luffSpeed: 1,
  luffBelly: 0.2,
  luffPerSec: 0.05,
  slamPitchV: 0.3,
  slamSpeed: 1.5,
  smallCd: 3.5,
  bigPitchV: 0.42,
  bigSpeed: 4,
  bigCd: 10,
} as const;

export interface Triggers {
  step(dt: number, s: TriggerInput, quiet: boolean, out: TriggerOut): TriggerOut;
}

/** Calibrated on the boat physics (roll accel p99 ~1, yaw accel p99 ~0.4, sail rate p99 ~1, bow-down pitchV p1 ~ -0.45 at full speed). */
export function createTriggers(rng: () => number): Triggers {
  let pRoll = 0,
    pYaw = 0,
    pSail = 0,
    init = false;
  let rope = 3,
    flap = 6,
    small = 0,
    big = 0; // seconds until each may fire again
  const cd = (r: readonly number[]): number => r[0]! + rng() * (r[1]! - r[0]!);
  const ropeCd = (sp: number): number =>
    cd(T.ropeCd) * (1 - (1 - T.ropeMovingScale) * clamp(Math.abs(sp) / T.ropeSpeedRef, 0, 1)); // a bit more often when moving
  return {
    step(dt, s, quiet, out) {
      out.rope = out.flap = out.small = out.big = false;
      out.level = 0;
      if (!(dt > 0)) return out;
      const rollAcc = init ? Math.abs(s.rollV - pRoll) / dt : 0;
      const yawAcc = init ? Math.abs(s.yawRate - pYaw) / dt : 0;
      const sailRate = init ? Math.abs(s.sailPhi - pSail) / dt : 0;
      pRoll = s.rollV;
      pYaw = s.yawRate;
      pSail = s.sailPhi;
      init = true;
      rope -= dt;
      flap -= dt;
      small -= dt;
      big -= dt;
      if (quiet) return out;
      if (rope <= 0 && (rollAcc > T.ropeRollAcc || yawAcc > T.ropeYawAcc)) {
        out.rope = true;
        rope = ropeCd(s.speed);
      }
      const luff = Math.abs(s.speed) < T.luffSpeed && Math.abs(s.belly) < T.luffBelly && rng() < T.luffPerSec * dt;
      if (flap <= 0 && (sailRate > T.flapSailRate || luff)) {
        out.flap = true;
        flap = cd(T.flapCd);
      }
      const slam = -s.pitchV,
        sp = Math.abs(s.speed);
      if (big <= 0 && slam > T.bigPitchV && sp > T.bigSpeed) {
        out.big = true;
        big = T.bigCd;
        small = T.bigCd;
        out.level = clamp((slam - T.bigPitchV) / 0.2 + 0.6, 0, 1);
      } else if (small <= 0 && slam > T.slamPitchV && sp > T.slamSpeed) {
        out.small = true;
        small = T.smallCd;
        out.level = clamp((slam - T.slamPitchV) / 0.15, 0, 1) * clamp(sp / 5, 0.3, 1);
      }
      return out;
    },
  };
}

// --- speed-driven one-shot schedulers ----------------------------------------------------------------

/** Bow splash tunables: rate (per s) at speed 0.05 .. full speed; below SPLASH_MIN_SPEED (fraction of max) none. */
export const SPLASH_MIN_SPEED = 0.05,
  SPLASH_RATE_SLOW = 0.2,
  SPLASH_RATE_FAST = 1,
  SPLASH_MIN_GAP = 0.35,
  SPLASH_FORCE_CREDIT = 2.2,
  SPLASH_QUIET_RATE = 0.4;
/** Soft sail flutter: interval (s) at slow .. full speed, minimum speed fraction. */
export const FLUTTER_SLOW = 6,
  FLUTTER_FAST = 1.5,
  FLUTTER_MIN_SPEED = 0.12;

/** Bow splashes per second for a speed fraction 0..1 (0 at standstill). */
export const splashRate = (sp: number): number => {
  const f = clamp(sp, 0, 1);
  return f < SPLASH_MIN_SPEED ? 0 : SPLASH_RATE_SLOW + (SPLASH_RATE_FAST - SPLASH_RATE_SLOW) * f;
};

export interface Splashes {
  step(dt: number, sp: number, pitchV: number, quiet: boolean): number;
}
/** Returns a splash level 0..1 (0 = none). Credit builds at splashRate; it is spent when the bow starts going down (pitchV crosses < 0), or anyway once it piles up. */
export function createSplashes(rng: () => number): Splashes {
  let credit = 0,
    gap = 0,
    prev = 0;
  return {
    step(dt, sp, pitchV, quiet) {
      const down = prev >= 0 && pitchV < 0;
      prev = pitchV;
      const rate = splashRate(sp) * (quiet ? SPLASH_QUIET_RATE : 1);
      if (!(dt > 0)) return 0;
      if (rate === 0) {
        credit = 0;
        return 0;
      }
      credit += rate * dt;
      gap -= dt;
      if (credit < 1 || gap > 0 || !(down || credit >= SPLASH_FORCE_CREDIT)) return 0;
      credit -= 1;
      gap = SPLASH_MIN_GAP;
      return clamp((0.3 + 0.7 * clamp(sp, 0, 1)) * (0.8 + 0.4 * rng()), 0, 1);
    },
  };
}

export interface Flutter {
  step(dt: number, sp: number, quiet: boolean): number;
}
/** Returns a flutter level 0..1 (0 = none), every 1.5-6 s depending on speed; skipped in quiet moments and when slow. */
export function createFlutter(rng: () => number): Flutter {
  let t = 2;
  return {
    step(dt, sp, quiet) {
      t -= dt;
      if (t > 0) return 0;
      const f = clamp(sp, 0, 1);
      t = (FLUTTER_SLOW + (FLUTTER_FAST - FLUTTER_SLOW) * f) * (0.8 + 0.4 * rng());
      return f < FLUTTER_MIN_SPEED || quiet ? 0 : f;
    },
  };
}

// --- quiet moments -------------------------------------------------------------------------------

export const QUIET_EVERY: readonly [number, number] = [240, 540];
export const QUIET_LEN: readonly [number, number] = [40, 90];

export interface Quiet {
  update(dt: number): boolean;
  readonly quiet: boolean;
}

/** Every 4-9 min a 40-90 s window of quiet (clock = sum of dt, i.e. only while playing). */
export function createQuiet(rng: () => number): Quiet {
  const between = (r: readonly [number, number]): number => r[0] + rng() * (r[1] - r[0]);
  let t = between(QUIET_EVERY),
    quiet = false;
  return {
    get quiet() {
      return quiet;
    },
    update(dt) {
      t -= dt;
      if (t <= 0) {
        quiet = !quiet;
        t = between(quiet ? QUIET_LEN : QUIET_EVERY);
      }
      return quiet;
    },
  };
}

// --- cities (d = distance from the boat to the city shore, m) ---------------------------------------
/** Audible range follows visibility (fog exp2 0.011: ~70% fogged at 100 m). */
/** City music gain: full within 25 m, smoothly 0 at 110 m. */
export const cityMusicGain = (d: number): number => 1 - smooth(25, 110, d);
/** Crowd chatter gain: full within 15 m, smoothly 0 at 80 m. */
export const chatterGain = (d: number): number => 1 - smooth(15, 80, d);
/** Festival fireworks bed: audible from far out (they carry), full within 150 m, gone at 1.4 km. */
export const fireworksGain = (d: number): number => 0.8 * (1 - smooth(150, 1400, d));
/** Festival bonfire crackle: close in only. */
export const bonfireGain = (d: number): number => 1 - smooth(8, 110, d);
/** Within this distance (m) of a city the game music hushes (a bit beyond where city music is audible). */
export const HUSH_RANGE = 140;

// --- weather beds (pure gain curves) -----------------------------------------------------------------
/** Peak gain of the loudest rain bed (the loops sit at ~-28 LUFS; this lifts them to about -26). */
export const MAX_RAIN_GAIN = 1.1;
export const MAX_DRIZZLE_GAIN = 0.9;
/** Rain dips by this factor in a quiet moment (drips and thunder thin out as well). */
export const RAIN_QUIET = 0.6;
/** Drips per second right after the rain stops (wet = 1). */
export const DRIP_RATE_MAX = 1.6;

export interface WeatherMixIn {
  rain: number;
  drizzle: number;
  wet: number;
  /** 0 (day) .. 1 (night, lamp on). */
  night: number;
  /** 0..1: the camera is close to the boat's sail (1) or far away (0). */
  near: number;
  quiet: boolean;
  /** 0..1: indoors under the cabin roof (the pause menu): no sail, wood overhead, the glass a little louder. */
  roof?: number;
}
export interface WeatherGains {
  canvas: number;
  deck: number;
  glass: number;
  drizzle: number;
  /** Drips per second (0 while it rains: the beds cover them). */
  dripRate: number;
}
export const makeWeatherGains = (): WeatherGains => ({ canvas: 0, deck: 0, glass: 0, drizzle: 0, dripRate: 0 });

/**
 * Rain beds: the canvas dominates near the sail, the deck takes over from further away, and the glass is a subtle
 * touch that grows with the lamp at night. Drizzle hisses on the water (a little more with rain). The sqrt makes
 * light rain audible early; the shares sum to about 1 so the total stays under MAX_RAIN_GAIN.
 */
export function weatherGains(w: WeatherMixIn, out: WeatherGains): WeatherGains {
  const rain = clamp(w.rain, 0, 1),
    dz = clamp(w.drizzle, 0, 1),
    near = clamp(w.near, 0, 1),
    night = clamp(w.night, 0, 1),
    wet = clamp(w.wet, 0, 1);
  const q = w.quiet ? RAIN_QUIET : 1,
    r = Math.sqrt(rain) * MAX_RAIN_GAIN * q;
  const roof = clamp(w.roof ?? 0, 0, 1);
  const glass = 0.12 + 0.2 * night + 0.12 * roof,
    canvas = (0.25 + 0.4 * near) * (1 - roof) + 0.04 * roof,
    deck = 1 - canvas - glass;
  out.canvas = r * canvas;
  out.deck = r * deck;
  out.glass = r * glass;
  out.drizzle = Math.min(1, Math.sqrt(dz) + 0.3 * rain) * MAX_DRIZZLE_GAIN * q * (0.7 + 0.3 * (1 - near));
  out.dripRate =
    DRIP_RATE_MAX * (w.quiet ? 0.4 : 1) * wet * wet * (1 - clamp(rain * 3, 0, 1)) * (1 - clamp(dz * 2, 0, 1));
  return out;
}

/** Seconds a flash's thunder lags it (light vs sound): 4..11 s, from the bearing so it is stable and allocation-free. */
export const thunderDelay = (az: number): number => 4 + 7 * (0.5 + 0.5 * Math.sin(az * 7.3 + 1.1));

/** 1 with the camera next to the boat (the sail), smoothly 0 from 12 m away. */
export const sailNear = (dist: number): number => 1 - smooth(3, 12, dist);

/** Foghorn: heard in mist from lighthouses within this range (m), never louder than HORN_GAIN. */
export const HORN_RANGE = 2400,
  HORN_GAIN = 0.3,
  HORN_SPACING = 9; // s between blasts of one group (the sample is ~7 s)
/** Characteristic: a group of 1-3 blasts (the lighthouse's own flash group: Fl(2) = 2, Fl(3) = 3) repeating every 55-100 s ("occasional"). */
export const hornPeriod = (lightPeriod: number): number => 40 + lightPeriod * 4;
export const hornBlasts = (kind: string): number => (kind === 'Fl(3)' ? 3 : kind === 'Fl(2)' ? 2 : 1);
/** Index of the blast whose start lies in (prev, now] of a cycle position, or -1. `prev > now` means the cycle wrapped; this assumes at most one wrap per call (frame dt << period), so a long stall can skip a blast. */
export function hornDue(prev: number, now: number, blasts: number): number {
  const from = prev > now ? -1 : prev;
  for (let i = 0; i < blasts; i++) {
    const t = i * HORN_SPACING;
    if (t > from && t <= now) return i;
  }
  return -1;
}
/** 0 in clear air; 1 in thick mist next to the lighthouse, falling to 0 at HORN_RANGE (only slightly dimmer than the mist is thick). */
export const hornLevel = (mist: number, dist: number): number =>
  clamp(mist, 0, 1) * (1 - smooth(300, HORN_RANGE, dist));
