/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHORE } from '../world/shore.ts';
import type { NearestIsland } from '../world/state.ts';
import { DEEP_DEPTH, MIN_DEPTH, SAFE_DEPTH, awayFrom, seabedDepth, steerOff, swimmable } from './swim.ts';

const r = 20,
  n = {
    dist: 0,
    shoreX: 0,
    shoreZ: 0,
    centerX: 100,
    centerZ: -50,
    radius: r * SHORE,
    hasTrees: false,
    treesX: 0,
    treesZ: 0,
  } satisfies NearestIsland;

test('seabedDepth: land is not water, depth grows monotonically offshore and is deep past ~1.5 R', () => {
  assert.ok(seabedDepth(n, 100, -50) < 0);
  let prev = -Infinity;
  for (let d = 0; d <= 2 * r * SHORE; d += 2) {
    const v = seabedDepth(n, 100 + d, -50);
    assert.ok(v >= prev - 0.5, `monotone at ${d}`); // the shoreline wobble can shift knots by a few metres, never the trend
    prev = Math.max(prev, v);
  }
  assert.ok(seabedDepth(n, 100 + 1.6 * r * SHORE, -50) >= DEEP_DEPTH);
});

test('seabedDepth: the swim limits sit between the waterline and the deep', () => {
  assert.ok(MIN_DEPTH < SAFE_DEPTH && SAFE_DEPTH < DEEP_DEPTH);
  assert.ok(seabedDepth(n, 100 + r * SHORE * 0.95, -50) < MIN_DEPTH); // the beach is out
  assert.ok(seabedDepth(n, 100 + r * SHORE * 1.1, -50) < MIN_DEPTH); // so is the swash and the first shelf
});

test('awayFrom points outward', () => {
  const o = { x: 0, z: 0 };
  awayFrom(n, 100, -150, o);
  assert.ok(Math.abs(o.x) < 1e-9 && Math.abs(o.z + 1) < 1e-9);
  awayFrom(n, 100, -50, o);
  assert.equal(Math.hypot(o.x, o.z), 1);
});

test('steerOff: shallow water cancels the inward velocity and pushes out; deep water leaves it alone', () => {
  const o = { x: 0, z: 0 };
  steerOff(0, 1, 0, -5, 2, MIN_DEPTH, SAFE_DEPTH, 7, o); // heading inward (-x) at the beach
  assert.ok(o.x >= 7 - 1e-9 && o.z === 2);
  steerOff(SAFE_DEPTH, 1, 0, -5, 2, MIN_DEPTH, SAFE_DEPTH, 7, o);
  assert.deepEqual(o, { x: -5, z: 2 });
});

test('swimmable: open sea yes, the beach no', () => {
  const src = (p: NearestIsland | null) => ({ shore: () => p });
  assert.ok(swimmable(src(null), 0, 0));
  assert.ok(!swimmable(src(n), 100 + r * SHORE, -50));
  assert.ok(swimmable(src(n), 100 + r * SHORE * 1.6, -50));
});
