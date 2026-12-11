/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GRASS, PALM_SPACING, decorate, inDock } from './decor.ts';
import { islandsInCell, type IslandData } from './gen.ts';
import { SHORE, shoreY } from './shore.ts';
import { nearestIsland, setLiveIslands } from './query.ts';
import type { NearestIsland } from './state.ts';

const sample = (n: number, seed = 1): IslandData[] => {
  const out: IslandData[] = [];
  for (let c = 0; out.length < n; c++) out.push(...islandsInCell(c % 300, Math.floor(c / 300) + 5, seed));
  return out.slice(0, n);
};
const islands = sample(1000);

test('decorate is deterministic and depends on the seed', () => {
  const i = islands[3]!;
  assert.deepEqual(decorate(i, 5), decorate(i, 5));
  assert.ok(islands.some((d) => JSON.stringify(decorate(d, 5)) !== JSON.stringify(decorate(d, 6))));
});

test('palms stand on land, keep spacing, and stay off the dock and the cliff', () => {
  let docks = 0, cliffs = 0;
  for (const i of islands) {
    const d = decorate(i, 9);
    if (d.dock) docks++;
    if (d.cliff) cliffs++;
    assert.ok(d.palms.length <= 9);
    if (!d.hasTrees) assert.equal(d.palms.length, 0);
    d.palms.forEach((p, k) => {
      const dist = Math.hypot(p.x - i.x, p.z - i.z) / i.r;
      assert.ok(dist >= GRASS && dist <= 1.0, `palm at ${dist} r`);
      assert.ok(p.scale >= 0.7 && p.scale <= 1.2);
      assert.ok(!inDock(d.dock, p.x, p.z));
      for (let j = 0; j < k; j++) assert.ok(Math.hypot(p.x - d.palms[j]!.x, p.z - d.palms[j]!.z) >= PALM_SPACING);
    });
    d.rocks.forEach((p) => { const q = Math.hypot(p.x - i.x, p.z - i.z) / i.r; assert.ok(q >= 1.04 && q <= 1.51); });
    assert.ok(d.rocks.length >= 1 && d.rocks.length <= 3);
  }
  assert.ok(docks > 0 && cliffs > 0, `docks ${docks}, cliffs ${cliffs}`);
});

test('hasTrees is ~55% on islands with r >= 10', () => {
  const big = islands.filter((i) => i.r >= 10);
  const f = big.filter((i) => decorate(i, 2).hasTrees).length / big.length;
  assert.ok(f > 0.45 && f < 0.65, `${f}`);
});

test('nearestIsland: shore point on the circle, correct distance, range cut-off', () => {
  setLiveIslands([{ x: 100, z: 0, r: 10, hasTrees: true, treesX: 101, treesZ: 2 }, { x: 0, z: 300, r: 8, hasTrees: false, treesX: 0, treesZ: 300 }]);
  const o = {} as NearestIsland;
  assert.ok(nearestIsland(30, 40, o));
  assert.equal(o.centerX, 100);
  assert.ok(Math.abs(o.dist - (Math.hypot(70, 40) - 10 * SHORE)) < 1e-9);
  assert.ok(Math.abs(Math.hypot(o.shoreX - 100, o.shoreZ) - 10 * SHORE) < 1e-9);
  assert.ok(o.hasTrees && o.treesX === 101);
  assert.ok(nearestIsland(100 + 10 * SHORE - 1, 3, o) && o.dist === 0);
  assert.equal(nearestIsland(5000, 5000, o), false);
  setLiveIslands([]);
});

test('shoreY: plateau, waterline at SHORE, shelf, deep below the seabed', () => {
  assert.equal(shoreY(0.5), 0.8);
  assert.ok(Math.abs(shoreY(SHORE)) < 1e-9);
  assert.ok(shoreY(1.6) < -1 && shoreY(1.6) > -1.5);
  assert.ok(shoreY(3) <= -12);
});
