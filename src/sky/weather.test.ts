/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORLD_SEED } from '../world/state.ts';
import {
  BLOCK_S,
  DWELL_MAX,
  DWELL_MIN,
  WEATHER_STATES,
  blockSegments,
  makeWeather,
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
