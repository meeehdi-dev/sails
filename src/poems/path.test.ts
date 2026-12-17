/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CABLE, MILE } from '../ui/mapview.ts';
import { areaPath, insideLoop, legPath } from './path.ts';

const centre = (p: Float32Array): [number, number] => {
  let cx = 0,
    cz = 0;
  // the harmonics average out over the 48 samples, so the mean is the loop's centre
  for (let k = 0; k < 48; k++) {
    cx += p[k * 2]! / 48;
    cz += p[k * 2 + 1]! / 48;
  }
  return [cx, cz];
};

test('legPath: exact endpoints, deterministic, seed-sensitive, within amplitude', () => {
  const p = legPath(10, -20, 1010, 380, 5);
  const n = p.length / 2;
  assert.equal(p[0], Math.fround(10));
  assert.equal(p[1], Math.fround(-20));
  assert.equal(p[n * 2 - 2], Math.fround(1010));
  assert.equal(p[n * 2 - 1], Math.fround(380));
  assert.deepEqual(legPath(10, -20, 1010, 380, 5), p);
  assert.notDeepEqual(legPath(10, -20, 1010, 380, 6), p);
  const len = Math.hypot(1000, 400),
    amp = Math.min(0.07 * len, 150);
  for (let k = 0; k < n; k++) {
    const rx = p[k * 2]! - 10,
      rz = p[k * 2 + 1]! + 20;
    const d = Math.abs((rx * 400 - rz * 1000) / len);
    assert.ok(d <= amp + 1e-2, `point ${k} off by ${d}`);
  }
});

test('legPath: point count is clamped', () => {
  assert.equal(legPath(0, 0, 10, 0, 1).length / 2, 13);
  assert.equal(legPath(0, 0, 100000, 0, 1).length / 2, 49);
});

test('areaPath: closed ~half-mile-radius loop, deterministic, seed-sensitive, target inside', () => {
  const a = areaPath(100, -50, 40, 3);
  assert.equal(a.length, 96);
  assert.deepEqual(areaPath(100, -50, 40, 3), a);
  assert.notDeepEqual(areaPath(100, -50, 40, 4), a);
  let offsetSeen = false;
  for (let seed = 0; seed < 200; seed++) {
    const p = areaPath(100, -50, 40, seed);
    const [cx, cz] = centre(p);
    if (Math.hypot(cx - 100, cz + 50) > 1) offsetSeen = true;
    assert.ok(Math.hypot(cx - 100, cz + 50) <= 0.25 * MILE + 1);
    for (let k = 0; k < 48; k++) {
      const r = Math.hypot(p[k * 2]! - cx, p[k * 2 + 1]! - cz);
      assert.ok(r >= 0.435 * MILE - 1 && r <= 0.565 * MILE + 1, `radius ${r} (seed ${seed})`);
    }
    assert.ok(Math.hypot(cx - 100, cz + 50) + 40 < 0.435 * MILE, 'target and zone inside'); // r_min bounds the loop
  }
  assert.ok(offsetSeen);
});

test('areaPath: custom radius keeps the target inside; a big zone centres it', () => {
  const r = 2 * CABLE;
  for (let seed = 0; seed < 100; seed++) {
    const p = areaPath(100, -50, 40, seed, r);
    const [cx, cz] = centre(p);
    for (let k = 0; k < 48; k++) {
      const d = Math.hypot(p[k * 2]! - cx, p[k * 2 + 1]! - cz);
      assert.ok(d >= 0.87 * r - 1 && d <= 1.13 * r + 1, `radius ${d} (seed ${seed})`);
    }
    assert.ok(insideLoop(p, 100, -50), 'target inside');
  }
  const big = areaPath(100, -50, 400, 3, r);
  const [cx, cz] = centre(big);
  assert.ok(Math.hypot(cx - 100, cz + 50) < 1, 'offset 0');
});

test('insideLoop: centre inside, far and just-past-rim points outside', () => {
  const p = areaPath(0, 0, 800, 1); // rad 800 > 0.8 * r: offset 0, centred on the origin
  assert.equal(insideLoop(p, 0, 0), true);
  assert.equal(insideLoop(p, 2 * 0.5 * MILE, 0), false);
  assert.equal(insideLoop(p, 0.5 * MILE * 1.13 + 5, 0), false);
});
