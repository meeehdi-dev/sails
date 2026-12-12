/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORLD_SEED } from './state.ts';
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

test('wind: pinned values for WORLD_SEED (regression guard: every player shares this wind)', () => {
  setWindSeed(WORLD_SEED);
  const w = { x: 0, z: 0, strength: 0 };
  const pins: [number, number, number, number][] = [
    [0, 0.528992, -0.848627, 0.498659],
    [1000, 0.38949, -0.921031, 0.645265],
    [86400.5, 0.499793, -0.866145, 0.32244],
    [170000000, 0.781961, -0.623327, 0.929141],
  ];
  for (const [t, x, z, s] of pins) {
    windAt(t, w);
    assert.ok(Math.abs(w.x - x) < 1e-6 && Math.abs(w.z - z) < 1e-6 && Math.abs(w.strength - s) < 1e-6, `t=${t}`);
  }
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
