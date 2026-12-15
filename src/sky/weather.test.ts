/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORLD_SEED } from '../world/state.ts';
import {
  BLOCK_S,
  DWELL_MAX,
  DWELL_MIN,
  FOG_K_CLEAR,
  WEATHER_STATES,
  blockSegments,
  fogAmount,
  fogDensity,
  makeWeather,
  timeOfDay,
  weatherAt,
  weatherFor,
  type Weather,
} from './weather.ts';

const KEYS = ['fog', 'grey', 'rain', 'drizzle', 'thunder', 'wet', 'mist', 'windCap', 'waveCap'] as const;
const vec = (w: Weather): number[] => KEYS.map((k) => w[k]);

test('weather: caps and amounts stay within 0..1 (never above clear)', () => {
  const w = makeWeather();
  for (let t = 0; t < BLOCK_S * 20; t += 37) {
    weatherAt(t, WORLD_SEED, w);
    for (const v of vec(w)) assert.ok(v >= 0 && v <= 1);
  }
});

test('weather: deterministic and random access', () => {
  const a = makeWeather(),
    b = makeWeather();
  weatherAt(123456.7, WORLD_SEED, a);
  weatherAt(5, WORLD_SEED, b); // another block in between
  weatherAt(123456.7, WORLD_SEED, b);
  assert.deepEqual(a, b);
  weatherAt(123456.7, WORLD_SEED + 1, b);
  let differs = false;
  for (let t = 0; t < BLOCK_S * 5 && !differs; t += 100) {
    weatherAt(t, WORLD_SEED, a);
    weatherAt(t, WORLD_SEED + 1, b);
    differs = a.state !== b.state;
  }
  assert.ok(differs, 'seed changes the weather');
});

test('weather: dwells are 300..900 s, segments tile the block, start/end calm', () => {
  for (let block = -3; block < 200; block++) {
    const g = blockSegments(WORLD_SEED, block);
    assert.ok(g.n >= 2);
    assert.equal(g.start[0], 0);
    for (let i = 0; i < g.n; i++) {
      const d = (i + 1 < g.n ? g.start[i + 1]! : BLOCK_S) - g.start[i]!;
      assert.ok(d >= DWELL_MIN - 1e-9 && d <= DWELL_MAX + 1e-9, `dwell ${d}`);
    }
    assert.ok(g.state[0]! <= 2 && g.state[g.n - 1]! <= 2, 'calm start/end');
  }
});

test('weather: every state is reachable', () => {
  const seen = new Set<string>();
  for (let block = 0; block < 400; block++) {
    const g = blockSegments(WORLD_SEED, block);
    for (let i = 0; i < g.n; i++) seen.add(WEATHER_STATES[g.state[i]!]!);
  }
  assert.equal(seen.size, WEATHER_STATES.length);
});

test('weather: continuous (incl. across block edges)', () => {
  const a = makeWeather(),
    b = makeWeather();
  let prev = vec(weatherAt(0, WORLD_SEED, a));
  for (let t = 0.5; t < BLOCK_S * 12; t += 0.5) {
    const cur = vec(weatherAt(t, WORLD_SEED, b));
    // 60 s smoothstep fade: max slope 1.5/60 per s, so < 0.02 per half second
    cur.forEach((v, i) => assert.ok(Math.abs(v - prev[i]!) < 0.02, `jump at ${t}`));
    prev = cur;
  }
});

test('weather: override gives the state exactly', () => {
  const w = makeWeather();
  assert.equal(weatherFor('mist', w).mist, 1);
  assert.equal(w.state, 'mist');
  assert.equal(weatherFor('clear', w).windCap, 1);
});

test('weather: sun burns mist off, still in 0..1', () => {
  const a = makeWeather(),
    b = makeWeather();
  // same mist state at 3:00 and 12:00 of the day
  timeOfDay(3 * 60, weatherFor('mist', a));
  timeOfDay(12 * 60, weatherFor('mist', b));
  assert.equal(a.mist, 1);
  assert.ok(b.mist < 0.2 && b.fog < a.fog);
  for (let h = 0; h < 24; h += 0.1) {
    for (const s of WEATHER_STATES) {
      timeOfDay(h * 60, weatherFor(s, a));
      for (const v of vec(a)) assert.ok(v >= 0 && v <= 1);
    }
  }
});

test('weather: thunder is rarer in the early morning than in the afternoon', () => {
  const count = (hour: number): number => {
    let n = 0;
    for (let block = 0; block < 600; block++) {
      const g = blockSegments(WORLD_SEED, block);
      for (let i = 0; i < g.n; i++) {
        const h = (((block * BLOCK_S + g.start[i]!) / 1440) % 1) * 24;
        if (Math.abs(h - hour) < 3 && WEATHER_STATES[g.state[i]!] === 'thunder') n++;
      }
    }
    return n;
  };
  assert.ok(count(4) < count(15));
});

test('weather: visibility (V98 = 1.978 / k) per state matches the design table', () => {
  const V98 = { clear: 820, haze: 450, mist: 75, drizzle: 300, rain: 200, thunder: 240, aftercalm: 700 };
  const w = makeWeather();
  for (const s of WEATHER_STATES) {
    const v = 1.978 / fogDensity(weatherFor(s, w).fog);
    assert.ok(Math.abs(v / V98[s] - 1) <= 0.15, `${s}: V98 ${v.toFixed(0)} vs ${V98[s]}`);
  }
});

test('weather: the boat (11 m) is under 10% fogged in every state at every hour', () => {
  const w = makeWeather();
  for (let h = 0; h < 24; h += 0.05)
    for (const s of WEATHER_STATES) {
      timeOfDay(h * 60, weatherFor(s, w));
      const f = fogAmount(11, fogDensity(w.fog));
      assert.ok(f < 0.1, `${s} @${h.toFixed(2)}h: ${f.toFixed(3)}`);
    }
});

test('weather: fogDensity is monotonic in fog and starts at the clear base', () => {
  assert.equal(fogDensity(0), FOG_K_CLEAR);
  for (let f = 0.01; f <= 1; f += 0.01) assert.ok(fogDensity(f) > fogDensity(f - 0.01));
});

test('weather: long-run state shares hit the tuned targets', () => {
  const target: Record<string, readonly [number, number]> = {
    clear: [28.5, 32.5],
    haze: [37, 41.5],
    mist: [3.5, 7.5],
    drizzle: [3.8, 7.8],
    rain: [8, 12],
    thunder: [2.5, 4.5],
    aftercalm: [3.8, 7.8],
  };
  const w = makeWeather(),
    count: Record<string, number> = {};
  let n = 0;
  for (const seed of [WORLD_SEED, 1, 2, 3, 4, 5, 6, 7]) {
    for (let t = 0; t < 20 * 86400; t += 30, n++) {
      weatherAt(t, seed, w);
      count[w.state] = (count[w.state] ?? 0) + 1;
    }
  }
  for (const [k, [lo, hi]] of Object.entries(target)) {
    const pct = (100 * (count[k] ?? 0)) / n;
    assert.ok(pct >= lo && pct <= hi, `${k} ${pct.toFixed(1)}% not in ${lo}..${hi}`);
  }
});
