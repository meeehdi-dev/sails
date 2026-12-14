/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORLD_SEED } from './state.ts';
import { setWindSeed, windAt, windBase, windCalm } from './wind.ts';

test('wind: unit direction, strength in 0..1, varies slowly', () => {
  const a = { x: 0, z: 0, strength: 0 },
    b = { x: 0, z: 0, strength: 0 };
  let lo = Infinity,
    hi = -Infinity;
  for (let t = 0; t < 2000; t += 5) {
    windAt(t, a);
    assert.ok(Math.abs(Math.hypot(a.x, a.z) - 1) < 1e-9);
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
    [0, 0.905205, 0.424976, 0.498659],
    [1000, 0.655351, -0.755324, 0.645265],
    [86400.5, 0.335793, -0.941936, 0.32244],
    [170000000, 0.317258, -0.948339, 0.929141],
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
});

test('wind: regimes veer and calm; continuous, seeded', () => {
  setWindSeed(WORLD_SEED);
  const a = { x: 0, z: 0, strength: 0 },
    b = { x: 0, z: 0, strength: 0 };
  const wrap = (d: number) => ((((d + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  const end = 30 * 86400;
  let n = 0,
    calm = 0,
    run = 0,
    longest = 0,
    pos = false,
    neg = false;
  for (let t = 0; t < end; t += 10) {
    windAt(t, a);
    n++;
    if (a.strength < 0.01) {
      run += 10;
      longest = Math.max(longest, run);
      calm++;
    } else run = 0;
    const rel = wrap(Math.atan2(a.z, a.x) - windBase());
    if (rel > Math.PI / 2) pos = true;
    if (rel < -Math.PI / 2) neg = true;
    assert.ok(a.strength >= 0 && a.strength <= 1 + 1e-9);
    assert.ok(windCalm(t) >= 0 && windCalm(t) <= 1);
  }
  assert.ok(calm / n > 0.05 && calm / n < 0.25, `calm fraction ${calm / n}`);
  assert.ok(longest >= 100, `longest calm ${longest}`);
  assert.ok(pos && neg, 'direction passes +-90deg on both sides');
  let big = 0;
  for (let k = 0; k < 1000; k++) {
    windAt(k * 600 - 200, a);
    windAt(k * 600 + 200, b);
    if (Math.abs(wrap(Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x))) > 1.05) big++;
  }
  assert.ok(big > 20, `big regime changes ${big}`);
  for (let t = 0; t < 20000; t += 1) {
    windAt(t, a);
    windAt(t + 1, b);
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.05, `dir t=${t}`);
    assert.ok(Math.abs(a.strength - b.strength) < 0.02, `str t=${t}`);
  }
  windAt(12345, a);
  setWindSeed(WORLD_SEED);
  windAt(12345, b);
  assert.deepEqual(a, b);
});
