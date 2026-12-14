/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCK_HALF_W, type Dock } from '../world/decor.ts';
import { MOOR_LAT, MOOR_RANGE, createMoor, moorSpot, stepMoor, type MoorBoat, type MoorSpot } from './moor.ts';

const dock: Dock = { x: 100, z: 50, yaw: 0.7 };
const spotOf = (b: MoorBoat): MoorSpot => moorSpot(dock, b.x, b.z, b.yaw, { x: 0, z: 0, yaw: 0 });
const boatNear = (over: Partial<MoorBoat> = {}): MoorBoat => {
  const s = spotOf({ x: dock.x + 9, z: dock.z - 3, yaw: dock.yaw + Math.PI, speed: 0, yawRate: 0, throttle: 0 });
  return { x: s.x + 4, z: s.z + 3, yaw: s.yaw + 0.3, speed: 0.5, yawRate: 0.1, throttle: 0.15, ...over };
};
const run = (m: ReturnType<typeof createMoor>, b: MoorBoat, thr: number, seconds: number): void => {
  for (let i = 0; i < seconds * 60; i++) stepMoor(m, b, dock, thr, 1 / 60);
};

test("the berth is beside the dock, off its planks, on the boat's own side", () => {
  const s = spotOf(boatNear());
  const across = (s.x - dock.x) * Math.cos(dock.yaw) - (s.z - dock.z) * Math.sin(dock.yaw);
  assert.ok(Math.abs(Math.abs(across) - MOOR_LAT) < 1e-9 && MOOR_LAT > DOCK_HALF_W + 1);
  const other = moorSpot(dock, dock.x - Math.cos(dock.yaw) * 5, dock.z + Math.sin(dock.yaw) * 5, 0, {
    x: 0,
    z: 0,
    yaw: 0,
  });
  assert.ok(Math.hypot(other.x - s.x, other.z - s.z) > 2 * DOCK_HALF_W, 'the other side is the other berth');
});

test('a slow, aligned boat in range eases into the spot (position + yaw) and stops; deterministic', () => {
  const run1 = (): MoorBoat => {
    const b = boatNear(),
      m = createMoor();
    run(m, b, 0, 8);
    return b;
  };
  const b = run1(),
    s = spotOf(b);
  assert.ok(Math.hypot(b.x - s.x, b.z - s.z) < 0.01);
  assert.ok(Math.abs(Math.atan2(Math.sin(b.yaw - s.yaw), Math.cos(b.yaw - s.yaw))) < 0.01);
  assert.equal(b.speed, 0);
  assert.deepEqual(b, run1());
});

test('too fast, too far or crosswise: no pull', () => {
  for (const over of [{ speed: 1.5 }, { x: dock.x + 60 }, { yaw: boatNear().yaw + 1.6 }]) {
    const b = boatNear(over),
      before = { x: b.x, z: b.z, yaw: b.yaw };
    run(createMoor(), b, 0, 2);
    assert.deepEqual({ x: b.x, z: b.z, yaw: b.yaw }, before, JSON.stringify(over));
  }
  assert.ok(MOOR_RANGE <= 12);
});

test('any throttle input releases it, and it does not grab the boat again while it leaves', () => {
  const b = boatNear(),
    m = createMoor();
  run(m, b, 0, 6);
  assert.ok(m.held);
  stepMoor(m, b, dock, 1, 1 / 60);
  assert.ok(!m.held);
  // the player pulls away at low speed: still no re-capture until it has moved off and come back
  b.speed = 0.6;
  const x0 = b.x;
  for (let i = 0; i < 120; i++) {
    b.x += 0.01;
    stepMoor(m, b, dock, 0, 1 / 60);
  }
  assert.ok(!m.held && b.x > x0);
});

test('no dock nearby clears the state', () => {
  const m = createMoor();
  run(m, boatNear(), 0, 1);
  assert.ok(m.held);
  stepMoor(m, boatNear(), null, 0, 1 / 60);
  assert.ok(!m.held);
});

test('steering alone also releases the berth', () => {
  const m = createMoor(),
    b = boatNear();
  run(m, b, 0, 8);
  assert.equal(m.held, true);
  stepMoor(m, b, dock, 0, 1 / 60, 1);
  assert.equal(m.held, false);
  assert.equal(m.latched, true);
});
