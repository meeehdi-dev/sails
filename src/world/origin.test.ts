/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REBASE, createOrigin, rebase, recenter } from './origin.ts';

test('origin snaps to multiples of REBASE and rebases only past REBASE', () => {
  const o = createOrigin(1e6, -750000);
  assert.equal(o.x % REBASE, 0);
  assert.equal(Math.abs(o.z % REBASE), 0);
  const sh = { x: 0, z: 0 };
  assert.equal(rebase(o, o.x + REBASE, o.z, sh), false);
  assert.equal(rebase(o, o.x + REBASE + 1, o.z, sh), true);
  assert.equal(sh.x % REBASE, 0);
  assert.equal(sh.z, 0);
  assert.ok(Math.abs(REBASE + 1 - sh.x) <= REBASE / 2);
  recenter(o, 0, 0);
  assert.deepEqual(o, { x: 0, z: 0 });
});
