/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legPath } from './path.ts';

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
