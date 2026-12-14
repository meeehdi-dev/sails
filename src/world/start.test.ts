/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SAND, SPAWN_CLEAR, islandsNear } from './gen.ts';
import { mulberry32 } from './rng.ts';
import { START_RANGE, randomStart, startBeside } from './start.ts';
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
      if (seed === WORLD_SEED) xs.add(Math.round(p.x));
    }
  }
  assert.ok(xs.size > 250);
});

test('startBeside: open water, facing the formation, for every form', () => {
  for (const form of ['single', 'twin', 'cove', 'chain', 'atoll', 'cluster', 'crescent', 'ring'] as const) {
    const p = startBeside(form, WORLD_SPAWN);
    assert.ok(p, form);
    assert.equal(islandsNear(p.x, p.z, 40, WORLD_SEED, []).length, 0, form);
    // the boat's heading (-sin yaw, -cos yaw) points at the formation: its nearest lobe lies ahead
    const fwd = (i: { x: number; z: number }): number => -(i.x - p.x) * Math.sin(p.yaw) - (i.z - p.z) * Math.cos(p.yaw);
    const ahead = islandsNear(p.x, p.z, 600, WORLD_SEED, []).filter((i) => i.form === form && fwd(i) > 0);
    assert.ok(ahead.length > 0, `${form}: yaw faces away`);
  }
});
