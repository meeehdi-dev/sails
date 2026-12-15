// PURE shared weather (no three, no DOM): a function of world time + seed, so every player sees the same sky.
// Time is cut into BLOCK_S blocks. Each block runs a seeded Markov chain with 300..900 s dwells and 60 s crossfades.
// A block starts in a seeded calm state and ends in the NEXT block's calm state, so blocks join without a jump
// and any time can be evaluated on its own (random access). Caps only ever lower wind and waves (never above clear).
import { DAY_REAL_S } from '../world/clock.ts';
import { hash3, mulberry32, smooth } from '../world/rng.ts';

export const WEATHER_STATES = ['clear', 'haze', 'mist', 'drizzle', 'rain', 'thunder', 'aftercalm'] as const;
export type WeatherState = (typeof WEATHER_STATES)[number];

export interface Weather {
  /** Dominant state (the incoming one past the middle of a crossfade). */
  state: WeatherState;
  /** 0..1 log-visibility: the fog coefficient is K_CLEAR * 11^fog (see fogDensity). */
  fog: number;
  /** 0..1 desaturate/darken the sky and light. */
  grey: number;
  rain: number;
  drizzle: number;
  thunder: number;
  /** 0..1 wet surfaces; lingers through the after-rain calm. */
  wet: number;
  mist: number;
  /** 0..1 multipliers: only ever lower the wind / wave strength. */
  windCap: number;
  waveCap: number;
}

export const makeWeather = (): Weather => ({
  state: 'clear',
  fog: 0,
  grey: 0,
  rain: 0,
  drizzle: 0,
  thunder: 0,
  wet: 0,
  mist: 0,
  windCap: 1,
  waveCap: 1,
});

/** Clear-air fog coefficient k in f = 1 - exp(-(d k)^2), and the k ratio between fog 0 and fog 1 (visibility V98 = 1.978 / k). */
export const FOG_K_CLEAR = 0.0024;
export const FOG_K_RATIO = 11;
export const fogDensity = (fog: number, base = FOG_K_CLEAR): number => base * FOG_K_RATIO ** fog;
export const fogAmount = (d: number, k: number): number => 1 - Math.exp(-((d * k) ** 2));

// fog, grey, rain, drizzle, thunder, wet, mist, windCap, waveCap  (indexed like WEATHER_STATES)
const P: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 1, 1], // clear
  [0.25, 0.2, 0, 0, 0, 0.1, 0, 1, 1], // haze
  [1, 0.35, 0, 0, 0, 0.3, 1, 0.6, 0.7], // mist
  [0.42, 0.6, 0, 1, 0, 0.8, 0, 0.8, 0.85], // drizzle
  [0.59, 0.9, 1, 0, 0, 1, 0, 0.75, 0.8], // rain
  [0.51, 0.95, 0.5, 0.5, 1, 1, 0, 0.7, 0.8], // distant thunder
  [0.07, 0.25, 0, 0, 0, 0.6, 0, 0.5, 0.5], // after-rain calm
];

/** Weighted transitions (no self transitions); every state is reachable. */
const NEXT: readonly (readonly (readonly [WeatherState, number])[])[] = [
  [
    ['haze', 9],
    ['mist', 0.3],
    ['drizzle', 0.6],
  ], // clear
  [
    ['clear', 6],
    ['mist', 0.2],
    ['drizzle', 0.9],
    ['rain', 2.6],
  ], // haze
  [
    ['clear', 4],
    ['haze', 5],
    ['drizzle', 0.5],
  ], // mist
  [
    ['rain', 3],
    ['haze', 4],
    ['clear', 1],
    ['aftercalm', 0.5],
    ['mist', 0.2],
    ['thunder', 0.3],
  ], // drizzle
  [
    ['thunder', 5],
    ['drizzle', 1],
    ['aftercalm', 3.5],
    ['haze', 0.8],
  ], // rain
  [
    ['rain', 3],
    ['aftercalm', 3.5],
    ['haze', 0.5],
  ], // thunder
  [
    ['clear', 4],
    ['haze', 5],
    ['mist', 0.3],
    ['drizzle', 0.3],
  ], // aftercalm
];

export const BLOCK_S = 7200;
export const DWELL_MIN = 300;
export const DWELL_MAX = 900;
export const FADE_S = 60;
const SALT = 0x57454154;

// Time of day (world clock: DAY_REAL_S real seconds per day; world time 0 is midnight). Pure, so every player agrees.
const hourOf = (worldSec: number): number => ((((worldSec / DAY_REAL_S) % 1) + 1) % 1) * 24;
/** 0 at night .. 1 at midday. */
const daylight = (h: number): number => smooth(6, 10, h) * (1 - smooth(17, 20, h));
/** Likelihood multiplier for moving into `to` at hour `h`: mist favours night/dawn, thunder needs a warm afternoon. */
function timeWeight(to: WeatherState, h: number): number {
  if (to === 'mist') return 1 + 2.5 * (1 - daylight(h)) * (1 - smooth(8, 10, h) * 0.5);
  if (to === 'thunder') return 0.45 + 1.05 * smooth(11, 15, h) * (1 - smooth(21, 24, h));
  if (to === 'rain') return 0.7 + 0.3 * smooth(9, 13, h);
  return 1;
}
const MAX_SEGS = BLOCK_S / DWELL_MIN;

const idx = (s: WeatherState): number => WEATHER_STATES.indexOf(s);

function blend(a: readonly number[], b: readonly number[], u: number, out: Weather): void {
  out.fog = a[0]! + (b[0]! - a[0]!) * u;
  out.grey = a[1]! + (b[1]! - a[1]!) * u;
  out.rain = a[2]! + (b[2]! - a[2]!) * u;
  out.drizzle = a[3]! + (b[3]! - a[3]!) * u;
  out.thunder = a[4]! + (b[4]! - a[4]!) * u;
  out.wet = a[5]! + (b[5]! - a[5]!) * u;
  out.mist = a[6]! + (b[6]! - a[6]!) * u;
  out.windCap = a[7]! + (b[7]! - a[7]!) * u;
  out.waveCap = a[8]! + (b[8]! - a[8]!) * u;
}

/** Fixed weather (the ?weather debug override). */
export function weatherFor(state: WeatherState, out: Weather): Weather {
  const p = P[idx(state)]!;
  blend(p, p, 0, out);
  out.state = state;
  return out;
}

/** The calm state a block starts in (and the previous block ends in). */
function calmStart(seed: number, block: number): number {
  const v = hash3(seed, block, SALT ^ 1) / 4294967296;
  return v < 0.4 ? 0 : v < 0.94 ? 1 : 2;
}

export interface Segments {
  seed: number;
  block: number;
  n: number;
  /** State index per segment. */
  state: Uint8Array;
  /** Start (seconds into the block) per segment; segment i ends where i+1 starts (the last at BLOCK_S). */
  start: Float64Array;
}
const seg: Segments = {
  seed: NaN,
  block: NaN,
  n: 0,
  state: new Uint8Array(MAX_SEGS + 1),
  start: new Float64Array(MAX_SEGS + 1),
};

/** The (cached, shared) segment list of one block. Valid until the next call. */
export function blockSegments(seed: number, block: number): Segments {
  if (seg.seed === seed && seg.block === block) return seg;
  const r = mulberry32(hash3(seed, block, SALT));
  let s = calmStart(seed, block),
    t = 0,
    n = 0;
  for (;;) {
    const rem = BLOCK_S - t;
    if (rem <= DWELL_MAX) {
      seg.state[n] = calmStart(seed, block + 1);
      seg.start[n++] = t;
      break;
    }
    seg.state[n] = s;
    seg.start[n++] = t;
    t += rem < 2 * DWELL_MIN + DWELL_MAX ? rem / 2 : DWELL_MIN + r() * (DWELL_MAX - DWELL_MIN);
    const h = hourOf(block * BLOCK_S + t);
    let w = r() * NEXT[s]!.reduce((a, e) => a + e[1] * timeWeight(e[0], h), 0);
    for (const [to, wt] of NEXT[s]!) {
      s = idx(to);
      if ((w -= wt * timeWeight(to, h)) < 0) break;
    }
  }
  seg.seed = seed;
  seg.block = block;
  seg.n = n;
  return seg;
}

/** Weather at world time `worldSec` for `seed`. Deterministic, allocation-free after a block change. */
export function weatherAt(worldSec: number, seed: number, out: Weather): Weather {
  const block = Math.floor(worldSec / BLOCK_S),
    u = worldSec - block * BLOCK_S,
    g = blockSegments(seed, block);
  let i = g.n - 1;
  while (i > 0 && g.start[i]! > u) i--;
  const cur = g.state[i]!,
    k = i > 0 ? (u - g.start[i]!) / FADE_S : 1;
  if (k >= 1) weatherFor(WEATHER_STATES[cur]!, out);
  else {
    const prev = g.state[i - 1]!,
      e = k * k * (3 - 2 * k);
    blend(P[prev]!, P[cur]!, e, out);
    out.state = WEATHER_STATES[k < 0.5 ? prev : cur]!;
  }
  return timeOfDay(worldSec, out);
}

/** Smooth, deterministic time-of-day modifiers (burn off mist, brighten after rain, add evening haze; all values stay in 0..1). */
export function timeOfDay(worldSec: number, out: Weather): Weather {
  const h = hourOf(worldSec),
    d = daylight(h);
  const burn = out.mist * 0.85 * d; // the sun burns the mist off
  out.mist -= burn;
  out.fog -= burn * 0.8;
  out.grey *= 1 - 0.4 * d * Math.min(1, Math.max(0, out.wet - out.rain - out.drizzle - out.thunder)); // bright after-rain
  out.fog += 0.12 * smooth(16, 19, h) * (1 - smooth(21, 23, h)) * (1 - out.fog); // evening haze
  return out;
}
