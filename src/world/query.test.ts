import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nearestIsland, setLiveIslands } from './query.ts';
import type { NearestIsland } from './state.ts';

const mk = (): NearestIsland => ({
  dist: 0,
  shoreX: 0,
  shoreZ: 0,
  centerX: 0,
  centerZ: 0,
  radius: 0,
  hasTrees: false,
  treesX: 0,
  treesZ: 0,
});
const isl = (x: number, z: number) => ({ x, z, r: 50, hasTrees: false, treesX: 0, treesZ: 0 });

test('nearestIsland except skips the given island', () => {
  const a = mk(),
    b = mk();
  setLiveIslands([isl(0, 0), isl(300, 0)]);
  assert.ok(nearestIsland(10, 0, a));
  assert.equal(a.centerX, 0);
  assert.ok(nearestIsland(10, 0, b, a));
  assert.equal(b.centerX, 300);
  setLiveIslands([isl(0, 0)]);
  assert.ok(nearestIsland(10, 0, a));
  assert.equal(nearestIsland(10, 0, b, a), false);
  setLiveIslands([]);
});
