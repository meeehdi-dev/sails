import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mulberry32 } from '../world/rng.ts';
import {
  WATER_TYPES,
  biteMean,
  castLine,
  makeBite,
  pressBite,
  reelIn,
  stepBite,
  waterType,
  type BiteAssist,
  type BiteConditions,
  type BiteEvent,
  type BiteMachine,
} from './bite.ts';
import { WEATHER_STATES } from '../sky/weather.ts';

const C: BiteConditions = { water: 'open', hour: 12, weather: 'clear', moon: 0.2 };

/** Step until `stop(event)` or `max` seconds; returns the events seen in order. */
function run(b: BiteMachine, rng: () => number, assist: BiteAssist, max: number, stop?: (e: BiteEvent) => boolean) {
  const seen: BiteEvent[] = [];
  for (let t = 0; t < max; t += 1 / 60) {
    const e = stepBite(b, 1 / 60, rng, assist);
    if (e === 'none') continue;
    seen.push(e);
    if (stop?.(e)) break;
  }
  return seen;
}

test('idle does nothing; cast only from idle', () => {
  const b = makeBite();
  assert.equal(stepBite(b, 1, Math.random, 'normal'), 'none');
  assert.equal(b.state, 'idle');
  assert.equal(castLine(b, C, mulberry32(1)), true);
  assert.equal(castLine(b, C, mulberry32(1)), false);
  assert.equal(b.state, 'cast');
});

test('cast -> wait -> nibbles -> bite -> catch', () => {
  const b = makeBite(),
    rng = mulberry32(7);
  castLine(b, C, rng);
  const ev = run(b, rng, 'normal', 200, (e) => e === 'bite');
  assert.equal(ev[0], 'landed');
  assert.ok(ev.filter((e) => e === 'nibble').length >= 2);
  assert.equal(ev.at(-1), 'bite');
  assert.equal(b.dip, 1);
  assert.equal(pressBite(b), true);
  assert.equal(b.state, 'catch');
  reelIn(b);
  assert.equal(b.state, 'idle');
});

test('pressing before the bite does nothing', () => {
  const b = makeBite(),
    rng = mulberry32(3);
  castLine(b, C, rng);
  run(b, rng, 'normal', 3);
  assert.equal(pressBite(b), false);
});

test('the bite window: 1.5 s normal, longer on the long setting', () => {
  for (const [assist, secs] of [
    ['normal', 1.5],
    ['long', 4],
  ] as const) {
    const b = makeBite(),
      rng = mulberry32(11);
    castLine(b, C, rng);
    run(b, rng, assist, 200, (e) => e === 'bite');
    let t = 0;
    while (b.state === 'bite') {
      stepBite(b, 1 / 60, rng, assist);
      t += 1 / 60;
    }
    assert.ok(Math.abs(t - secs) < 0.05, `${assist}: ${t}`);
    assert.equal(b.state, 'missed');
  }
});

test('a missed bite keeps the line in and waits again, no penalty', () => {
  const b = makeBite(),
    rng = mulberry32(5);
  castLine(b, C, rng);
  const ev = run(b, rng, 'normal', 400, (e) => e === 'missed');
  assert.equal(ev.at(-1), 'missed');
  run(b, rng, 'normal', 3);
  assert.equal(b.state, 'wait');
  const again = run(b, rng, 'normal', 200, (e) => e === 'bite');
  assert.equal(again.at(-1), 'bite');
});

test('auto assist catches by itself', () => {
  const b = makeBite(),
    rng = mulberry32(2);
  castLine(b, C, rng);
  const ev = run(b, rng, 'auto', 300, (e) => e === 'caught');
  assert.equal(ev.at(-1), 'caught');
  assert.equal(b.state, 'catch');
});

test('mean bite time stays within 30..90 s for every condition; waits average near the mean', () => {
  for (const water of WATER_TYPES)
    for (const weather of WEATHER_STATES)
      for (const hour of [0, 6, 12, 18, 23])
        for (const moon of [0, 0.5]) {
          const m = biteMean({ water, hour, weather, moon });
          assert.ok(m >= 30 && m <= 90, `${water} ${weather} ${hour}: ${m}`);
        }
  const rng = mulberry32(9);
  let sum = 0;
  const n = 2000,
    b = makeBite();
  for (let i = 0; i < n; i++) {
    reelIn(b);
    castLine(b, C, rng);
    sum += b.wait;
  }
  assert.ok(Math.abs(sum / n - biteMean(C)) < 3);
});

test('busier water, dusk, rain and full moon bite faster', () => {
  assert.ok(biteMean({ ...C, water: 'city' }) < biteMean(C));
  assert.ok(biteMean({ ...C, hour: 18 }) < biteMean(C));
  assert.ok(biteMean({ ...C, weather: 'rain' }) < biteMean(C));
  assert.ok(biteMean({ ...C, moon: 0.5 }) < biteMean(C));
});

test('waterType', () => {
  assert.equal(waterType(null, null, 0), 'open');
  assert.equal(waterType(50, null, 0), 'island');
  assert.equal(waterType(50, 100, 0), 'city');
  assert.equal(waterType(50, 100, 0.9), 'mist');
  assert.equal(waterType(500, 500, 0), 'open');
});

test('reelIn works from any state', () => {
  const b = makeBite(),
    rng = mulberry32(4);
  castLine(b, C, rng);
  run(b, rng, 'normal', 5);
  reelIn(b);
  assert.equal(b.state, 'idle');
  assert.equal(b.dip, 0);
});
