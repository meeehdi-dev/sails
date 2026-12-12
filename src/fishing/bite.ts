// PURE fishing state machine (no three, no DOM): idle -> cast -> wait -> nibbles -> bite -> catch.
// A bite that is not answered in time is just "it wasn't hungry": the line stays in and the wait starts over (no penalty).
import type { WeatherState } from '../sky/weather.ts';

/** Bite window setting: quick (1.5 s), relaxed (4 s) or the fish is caught for you (accessibility). */
export const BITE_ASSISTS = ['normal', 'long', 'auto'] as const;
export type BiteAssist = (typeof BITE_ASSISTS)[number];

export const WATER_TYPES = ['open', 'island', 'city', 'mist'] as const;
export type WaterType = (typeof WATER_TYPES)[number];

export type BiteState = 'idle' | 'cast' | 'wait' | 'nibbles' | 'bite' | 'catch' | 'missed';
/** What a step produced: one event at most per step. */
export type BiteEvent = 'none' | 'landed' | 'nibble' | 'bite' | 'missed' | 'caught';

export interface BiteConditions {
  water: WaterType;
  /** 0..24 */
  hour: number;
  weather: WeatherState;
  /** Lunar phase 0..1 (0 new, 0.5 full). */
  moon: number;
}

export interface BiteMachine {
  state: BiteState;
  /** Seconds in the current state. */
  t: number;
  /** Seconds the current wait lasts. */
  wait: number;
  /** Seconds the bite waits for an answer (set when the bite starts). */
  window: number;
  /** Nibbles this sequence, and the last one seen. */
  n: number;
  k: number;
  /** Bobber pull 0..1: ~0.55 for a nibble, 1 for the bite. */
  dip: number;
  /** Mean seconds between bites for the conditions of this cast. */
  mean: number;
}

/** Seconds the line is in the air. */
export const CAST_S = 0.8;
const NIBBLE_GAP = 0.9,
  MISSED_S = 2.5,
  AUTO_DELAY = 0.45;
/** Seconds the bite waits for the player. */
export const WINDOW_S: Record<BiteAssist, number> = { normal: 1.5, long: 4, auto: AUTO_DELAY };

const WATER_MEAN: Record<WaterType, number> = { open: 68, island: 54, city: 48, mist: 60 };
const WEATHER_MUL: Record<WeatherState, number> = {
  clear: 1,
  haze: 0.95,
  mist: 1,
  drizzle: 0.85,
  rain: 0.8,
  thunder: 1.25,
  aftercalm: 0.85,
};
const inHours = (h: number, from: number, to: number): boolean =>
  from <= to ? h >= from && h < to : h >= from || h < to;

/** Mean seconds between bites, 30..90: busier near land, at dawn and dusk, in the rain and under a full moon. */
export function biteMean(c: BiteConditions): number {
  let m = WATER_MEAN[c.water] * WEATHER_MUL[c.weather];
  if (inHours(c.hour, 5, 8) || inHours(c.hour, 17, 20)) m *= 0.8;
  else if (inHours(c.hour, 22, 4)) m *= 1.1;
  if (Math.abs(c.moon - 0.5) < 0.1) m *= 0.88;
  return Math.min(90, Math.max(30, m));
}

/** Classify the water from the distance (m) to the nearest island and city (null: none near) and the mist level. */
export function waterType(islandDist: number | null, cityDist: number | null, mist: number): WaterType {
  if (mist > 0.6) return 'mist';
  if (cityDist !== null && cityDist < 220) return 'city';
  if (islandDist !== null && islandDist < 140) return 'island';
  return 'open';
}

export const makeBite = (): BiteMachine => ({
  state: 'idle',
  t: 0,
  wait: 0,
  window: WINDOW_S.normal,
  n: 0,
  k: -1,
  dip: 0,
  mean: 60,
});

const pickWait = (mean: number, rng: () => number): number => mean * (0.6 + 0.8 * rng());

function enter(b: BiteMachine, s: BiteState): void {
  b.state = s;
  b.t = 0;
  b.dip = s === 'bite' ? 1 : 0;
}

/** Throw the line out (only from idle). */
export function castLine(b: BiteMachine, c: BiteConditions, rng: () => number): boolean {
  if (b.state !== 'idle') return false;
  enter(b, 'cast');
  b.mean = biteMean(c);
  b.wait = pickWait(b.mean, rng);
  return true;
}

/** Answer a bite: true when it landed a fish. Pressing at any other time does nothing here. */
export function pressBite(b: BiteMachine): boolean {
  if (b.state !== 'bite') return false;
  enter(b, 'catch');
  return true;
}

/** Pull the line in (leaving, giving up, or after a catch): back to idle from anywhere. */
export function reelIn(b: BiteMachine): void {
  enter(b, 'idle');
}

export function stepBite(b: BiteMachine, dt: number, rng: () => number, assist: BiteAssist): BiteEvent {
  if (b.state === 'idle' || b.state === 'catch') return 'none';
  b.t += dt;
  switch (b.state) {
    case 'cast':
      if (b.t >= CAST_S) {
        enter(b, 'wait');
        return 'landed';
      }
      break;
    case 'wait':
      if (b.t >= b.wait) {
        enter(b, 'nibbles');
        b.n = 2 + Math.floor(rng() * 3);
        b.k = -1;
      }
      break;
    case 'nibbles': {
      if (b.t >= b.n * NIBBLE_GAP + 0.4) {
        enter(b, 'bite');
        b.window = WINDOW_S[assist];
        return 'bite';
      }
      const k = Math.floor(b.t / NIBBLE_GAP),
        u = (b.t - k * NIBBLE_GAP) / NIBBLE_GAP;
      b.dip = k < b.n && u < 0.4 ? 0.55 * Math.sin((u / 0.4) * Math.PI) : 0;
      if (k < b.n && k !== b.k) {
        b.k = k;
        return 'nibble';
      }
      break;
    }
    case 'bite':
      if (assist === 'auto' ? b.t >= AUTO_DELAY : b.t >= b.window) {
        const caught = assist === 'auto';
        enter(b, caught ? 'catch' : 'missed');
        return caught ? 'caught' : 'missed';
      }
      break;
    case 'missed':
      if (b.t >= MISSED_S) {
        enter(b, 'wait');
        b.wait = pickWait(b.mean, rng);
      }
      break;
  }
  return 'none';
}
