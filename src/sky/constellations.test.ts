/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORLD_EPOCH_MS, worldClock, type WorldClock } from '../world/clock.ts';
import { WORLD_SEED } from '../world/state.ts';
import { constellation, starCount, twinkleAt, twinkleEnv, TWINKLE_EVERY } from './constellations.ts';
import { addFind, type SkyLog, currentK, demoSky, foundMask, sanitizeSky } from './skylog.ts';
import { makeWeather, weatherFor } from './weather.ts';

test('constellations are deterministic, 12..20 stars, above the horizon, on the unit sphere', () => {
  for (let k = 0; k < 24; k++) {
    const a = constellation(k, WORLD_SEED);
    assert.deepEqual(a, constellation(k, WORLD_SEED));
    assert.ok(a.stars.length >= 12 && a.stars.length <= 20);
    assert.equal(a.stars.length, starCount(k, WORLD_SEED));
    assert.match(a.name, /^The \w+ \w+$/);
    for (const s of a.stars) {
      assert.ok(Math.abs(Math.hypot(s.x, s.y, s.z) - 1) < 1e-9);
      assert.ok(s.y > 0.25, `star too low: ${s.y}`);
      assert.ok(Math.abs(s.mx) <= 1.45 && Math.abs(s.my) <= 1.45);
    }
    for (const [i, j] of a.lines) assert.ok(i < a.stars.length && j < a.stars.length && i !== j);
  }
  assert.notDeepEqual(constellation(0, WORLD_SEED).stars, constellation(1, WORLD_SEED).stars);
  assert.notEqual(constellation(0, 1).name + constellation(1, 1).name, '');
});

const clock: WorldClock = { worldSec: 0, hour: 0, day: 0, moon: 0, night: false };
const clear = makeWeather();

/** A world second at `hour` (0..24) on day `day`. */
const at = (day: number, hour: number): number => (day + hour / 24) * 1440;

/** The first world second in [from, from+span) where a twinkle is active (any weather), or -1. */
function findWindow(from: number, span: number, night: boolean): number {
  for (let t = from; t < from + span; t += 1)
    if (twinkleEnv(t) > 0.99 && worldClock(WORLD_EPOCH_MS + t * 1000, clock).night === night) return t;
  return -1;
}

test('twinkle: ~every 10 min, ~20 s, one unfound star, same for everyone, night + clear only', () => {
  const c = constellation(0, WORLD_SEED);
  const t = findWindow(at(10, 0), 6000, true);
  assert.ok(t > 0, 'a window exists each slot');
  const i = twinkleAt(t, c, 0, clear);
  assert.ok(i >= 0 && i < c.stars.length);
  assert.equal(twinkleAt(t, c, 0, clear), i);
  assert.equal(twinkleAt(t + 0.5, c, 0, clear), i, 'stable through the window');
  // an already-found star never twinkles
  const mask = (1 << i) | 0b1;
  const j = twinkleAt(t, c, mask, clear);
  assert.ok(j >= 0 && ((mask >> j) & 1) === 0);
  assert.equal(twinkleAt(t, c, 2 ** c.stars.length - 1, clear), -1);
  // finding other stars mid-window never moves the twinkle, unless it is the twinkling star itself
  for (let b = 0; b < c.stars.length; b++) if (b !== i) assert.equal(twinkleAt(t, c, 1 << b, clear), i);
  // the window is ~20 s, once per slot
  let on = 0;
  for (let s = Math.floor(t / TWINKLE_EVERY) * TWINKLE_EVERY, e = s + TWINKLE_EVERY, x = s; x < e; x++)
    if (twinkleEnv(x) > 0) on++;
  assert.ok(on >= 18 && on <= 24, `window ${on}s`);
  // weather blocks it
  for (const w of ['mist', 'rain', 'drizzle', 'thunder'] as const)
    assert.equal(twinkleAt(t, c, 0, weatherFor(w, makeWeather())), -1, w);
  // daytime blocks it
  const day = findWindow(at(10, 0), 6000, false);
  assert.ok(day > 0);
  assert.equal(twinkleAt(day, c, 0, clear), -1);
});

test('sky log: sanitize, find, current constellation advances', () => {
  assert.deepEqual(sanitizeSky(null).finds, []);
  const bad = sanitizeSky({
    finds: [{ k: 0, i: 1, at: 5 }, { k: 0, i: 1, at: 6 }, { k: -1, i: 0, at: 1 }, { k: 'x' }, 7],
  });
  assert.equal(bad.finds.length, 1);
  const log = sanitizeSky(null);
  assert.equal(currentK(log, WORLD_SEED), 0);
  assert.equal(addFind(log, 0, 3, 1, WORLD_SEED), true);
  assert.equal(addFind(log, 0, 3, 2, WORLD_SEED), false);
  assert.equal(foundMask(log, 0, WORLD_SEED), 1 << 3);
  const n = starCount(0, WORLD_SEED);
  const demo = demoSky(n + 2, WORLD_SEED, 1e12);
  assert.equal(currentK(demo, WORLD_SEED), 1);
  // stray star indices are dropped, and stray bits never count toward completion
  assert.equal(
    sanitizeSky({
      finds: [
        { k: 0, i: n, at: 1 },
        { k: 0, i: 31, at: 1 },
      ],
    }).finds.length,
    0,
  );
  const stray: SkyLog = { finds: [{ k: 0, i: n + 3, at: 1 }], done: [], floor: 0 };
  assert.equal(foundMask(stray, 0, WORLD_SEED), 0);
  assert.equal(addFind(stray, 0, n, 1, WORLD_SEED), false);
  assert.equal(currentK(stray, WORLD_SEED), 0);
  assert.equal(foundMask(demo, 1, WORLD_SEED), 0b11);
});
