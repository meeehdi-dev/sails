import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPending } from './pendingvisits.ts';

test('pending visits survive until confirmed, keep order, ignore repeats and stay bounded', () => {
  const p = createPending<string>(3);
  p.add('visit:a', 'A');
  p.add('visit:a', 'A2');
  p.add('pass:b', 'B');
  assert.deepEqual(p.list(), ['A', 'B']);
  p.done('visit:a');
  assert.ok(!p.has('visit:a') && p.has('pass:b'));
  for (const k of ['c', 'd', 'e']) p.add(k, k);
  assert.deepEqual(p.list(), ['c', 'd', 'e'], 'oldest dropped past the cap');
  p.clear();
  assert.deepEqual(p.list(), []);
});
