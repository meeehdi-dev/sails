/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY_REAL_S, LUNAR_DAYS, WORLD_EPOCH_MS, debugOffsetMs, worldClock, type WorldClock } from './clock.ts';

const out = (): WorldClock => ({ worldSec: 0, hour: 0, day: 0, moon: 0, night: false });
const at = (sec: number): WorldClock => worldClock(WORLD_EPOCH_MS + sec * 1000, out());

test('clock: epoch is midnight of day 0, new moon', () => {
  const c = at(0);
  assert.deepEqual([c.worldSec, c.hour, c.day, c.moon, c.night], [0, 0, 0, 0, true]);
});
test('clock: hour and day boundaries', () => {
  assert.equal(at(DAY_REAL_S / 2).hour, 12);
  assert.equal(at(DAY_REAL_S / 2).night, false);
  assert.equal(at(DAY_REAL_S - 0.001).day, 0);
  assert.ok(at(DAY_REAL_S - 0.001).hour > 23.99);
  const d1 = at(DAY_REAL_S);
  assert.deepEqual([d1.day, d1.hour], [1, 0]);
  // night matches the sky's lampFade = 0.5 crossing (~18:05 dusk, ~05:55 dawn)
  assert.equal(at((DAY_REAL_S * 18.2) / 24).night, true);
  assert.equal(at((DAY_REAL_S * 18) / 24).night, false);
  assert.equal(at((DAY_REAL_S * 5.8) / 24).night, true);
  assert.equal(at((DAY_REAL_S * 6) / 24).night, false);
});
test('clock: the lunar cycle is a realistic 29-30 days', () => {
  assert.ok([29, 30].includes(LUNAR_DAYS));
});
test('clock: moon cycles every LUNAR_DAYS and wraps', () => {
  assert.equal(at(DAY_REAL_S * (LUNAR_DAYS / 2)).moon, 0.5);
  assert.equal(at(DAY_REAL_S * LUNAR_DAYS).moon, 0);
  assert.ok(at(DAY_REAL_S * LUNAR_DAYS - 0.001).moon > 0.9999);
});
test('clock: times before the epoch still land in range', () => {
  const c = at(-1);
  assert.equal(c.day, -1);
  assert.ok(c.hour > 23.9 && c.hour < 24 && c.moon > 0.99 && c.moon < 1);
});
test('debug offset: pins hour and nearest moon phase', () => {
  const now = WORLD_EPOCH_MS + 123456789;
  for (const [h, m] of [
    [6, 0.5],
    [22.5, 0.25],
    [0, 0.99],
  ] as const) {
    const c = worldClock(now + debugOffsetMs(now, h, m), out());
    assert.ok(Math.abs(c.hour - h) < 1e-6, `hour ${h} -> ${c.hour}`);
    const d = Math.abs(c.moon - m);
    assert.ok(Math.min(d, 1 - d) <= 1 / (2 * LUNAR_DAYS) + 1e-6, `moon ${m} -> ${c.moon}`);
  }
  assert.equal(debugOffsetMs(now, null, null), 0);
});
