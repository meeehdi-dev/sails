import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRemoteRig, stepRemoteRig } from './rig.ts';

test('remote rig: snaps first, then eases; leeward trim; hoist falls back to speed', () => {
  const r = createRemoteRig();
  // yaw 0, wind toward +X (beam): boom to +X, hoist from the fix
  stepRemoteRig(r, 0.016, 0, 3, 1, 0, 1, 0.8);
  assert.ok(r.trim > 0.7 && r.hoist === 0.8);
  stepRemoteRig(r, 0.016, 0, 3, -1, 0, 1, 0.2); // gybe: eases, doesn't jump
  assert.ok(r.trim > 0 && r.hoist > 0.7);
  for (let i = 0; i < 600; i++) stepRemoteRig(r, 0.016, 0, 3, -1, 0, 1, 0.2);
  assert.ok(r.trim < -0.7 && Math.abs(r.hoist - 0.2) < 0.01);
  const f = createRemoteRig(); // no hoist in the fix, no wind
  stepRemoteRig(f, 0.016, 0, 3, 1, 0, 0, undefined);
  assert.equal(f.hoist, 1);
  assert.equal(f.trim, 0);
  const g = createRemoteRig();
  stepRemoteRig(g, 0.016, 0, 0, 1, 0, 1, undefined);
  assert.equal(g.hoist, 0);
  const h = createRemoteRig(); // reversing: sails down
  stepRemoteRig(h, 0.016, 0, -3, 1, 0, 0, undefined);
  assert.equal(h.hoist, 0);
});
