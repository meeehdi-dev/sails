/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setWindSeed, windAt, windBase } from './wind.ts';

test('wind: unit direction, strength in 0.3..1, varies slowly', () => {
  const a = { x: 0, z: 0, strength: 0 },
    b = { x: 0, z: 0, strength: 0 };
  let lo = Infinity,
    hi = -Infinity;
  for (let t = 0; t < 2000; t += 5) {
    windAt(t, a);
    assert.ok(Math.abs(Math.hypot(a.x, a.z) - 1) < 1e-9);
    assert.ok(a.strength >= 0.3 - 1e-9 && a.strength <= 1 + 1e-9);
    lo = Math.min(lo, a.strength);
    hi = Math.max(hi, a.strength);
    windAt(t + 1, b);
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05, 'direction changes slowly');
  }
  assert.ok(hi - lo > 0.4, 'strength varies');
});

test('wind: seeded per world, deterministic, prevailing angle covers the circle', () => {
  const at = (seed: number) => {
    setWindSeed(seed);
    return { base: windBase(), w: windAt(123, { x: 0, z: 0, strength: 0 }) };
  };
  const a1 = at(1),
    a2 = at(1),
    b = at(2);
  assert.deepEqual(a1, a2);
  assert.notEqual(a1.base, b.base);
  assert.notEqual(a1.w.x, b.w.x);
  const bases = Array.from({ length: 200 }, (_, i) => at(i + 1000).base);
  assert.ok(Math.min(...bases) < 0.5 && Math.max(...bases) > 5.8 && bases.every((x) => x >= 0 && x < Math.PI * 2));
  setWindSeed(1);
  const w = windAt(0, { x: 0, z: 0, strength: 0 });
  assert.ok(Math.abs(Math.atan2(w.z, w.x) - windBase()) < 0.31, 'swing stays near the base');
});
