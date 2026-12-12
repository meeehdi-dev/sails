/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flashAt, makeFlash } from './flash.ts';

test('flash: none without thunder, faint and deterministic with it', () => {
  const a = makeFlash(),
    b = makeFlash();
  let peak = 0,
    lit = 0,
    n = 0;
  for (let t = 0; t < 3600; t += 0.1, n++) {
    flashAt(t, 7, 0, a);
    assert.equal(a.level, 0);
    flashAt(t, 7, 1, a);
    flashAt(t, 7, 1, b);
    assert.deepEqual(a, b);
    assert.ok(a.level >= 0 && a.level <= 0.4 + 1e-9);
    peak = Math.max(peak, a.level);
    if (a.level > 0.02) lit++;
  }
  assert.ok(peak > 0.2, 'some flashes happen');
  assert.ok(lit / n < 0.15, 'slow and sparse');
});
