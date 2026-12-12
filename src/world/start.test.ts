/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAND, SPAWN_CLEAR, islandsNear } from './gen.ts';
import { mulberry32 } from './rng.ts';
import { secretsNear, secretSolids } from './secrets.ts';
import { START_RANGE, randomStart } from './start.ts';
import { WORLD_SEED, WORLD_SPAWN } from './state.ts';

test('randomStart: within range, never on or near land, varied', () => {
  const xs = new Set<number>();
  for (const seed of [WORLD_SEED, 1, 2, 3]) {
    for (let n = 0; n < 300; n++) {
      const p = randomStart(mulberry32(n * 7919 + seed), seed);
      assert.ok(Math.hypot(p.x - WORLD_SPAWN.x, p.z - WORLD_SPAWN.z) <= START_RANGE);
      for (const i of islandsNear(p.x, p.z, 2000, seed, [])) {
        assert.ok(Math.hypot(i.x - p.x, i.z - p.z) - SAND * i.r >= SPAWN_CLEAR, `start on ${i.id}`);
      }
      for (const q of secretsNear(p.x, p.z, 400, seed, []))
        for (const c of secretSolids(q)) assert.ok(Math.hypot(c.x - p.x, c.z - p.z) > c.r + 10, `start in ${q.id}`);
      if (seed === WORLD_SEED) xs.add(Math.round(p.x));
    }
  }
  assert.ok(xs.size > 250);
});
