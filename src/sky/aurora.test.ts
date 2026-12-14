/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY_REAL_S, LUNAR_DAYS } from '../world/clock.ts';
import { NIGHTS_PER_CYCLE, auroraAt, auroraNight, auroraShown } from './aurora.ts';
import { makeWeather, weatherFor } from './weather.ts';

test('each lunar cycle has 1..3 aurora nights, about 3 on average', () => {
  let total = 0;
  for (let c = 0; c < 200; c++) {
    let n = 0;
    for (let d = 0; d < LUNAR_DAYS; d++) if (auroraNight(c * LUNAR_DAYS + d)) n++;
    assert.ok(n >= 1 && n <= NIGHTS_PER_CYCLE, `cycle ${c}: ${n}`);
    total += n;
  }
  assert.ok(total / 200 > 2.5, `${total / 200}`);
});

test('strength is 0..1, zero by day, and peaks on aurora nights only', () => {
  let peak = 0;
  for (let d = 0; d < 120; d++)
    for (let h = 0; h < 24; h += 0.25) {
      const a = auroraAt((d + h / 24) * DAY_REAL_S);
      assert.ok(a >= 0 && a <= 1);
      if (h >= 8 && h <= 16) assert.equal(a, 0, 'daytime');
      if (a > 0) assert.ok(auroraNight(Math.floor(d + h / 24 - 0.5)));
      peak = Math.max(peak, a);
    }
  assert.equal(peak, 1);
});

test('deterministic, and eased (no jump between close times)', () => {
  assert.equal(auroraAt(123456.7), auroraAt(123456.7));
  for (let t = 0; t < 40 * DAY_REAL_S; t += 5) assert.ok(Math.abs(auroraAt(t + 5) - auroraAt(t)) < 0.1);
});

test('only clear nights show it', () => {
  const w = makeWeather();
  assert.equal(auroraShown(1, 1, w), 1);
  assert.equal(auroraShown(1, 0, w), 0);
  for (const s of ['mist', 'rain', 'drizzle', 'thunder'] as const) assert.equal(auroraShown(1, 1, weatherFor(s, w)), 0);
});
