import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convexHull, insetConvex, type P2 } from './mask.ts';

test('hull drops interior points', () => {
  const h = convexHull([
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
    [1, 1],
    [1, 0.5],
  ]);
  assert.equal(h.length, 4);
});

test('inset shrinks a square by d on every side', () => {
  const sq: P2[] = convexHull([
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ]);
  const s = insetConvex(sq, 0.1);
  for (const [x, z] of s) {
    assert.ok(Math.abs(Math.abs(x - 1) - 0.9) < 1e-9);
    assert.ok(Math.abs(Math.abs(z - 1) - 0.9) < 1e-9);
  }
});
