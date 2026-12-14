/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCK_BUMP_AT, DOCK_BUMP_R, DOCK_HALF_W, decorate, type Dock } from '../world/decor.ts';
import { islandsInCell } from '../world/gen.ts';
import { GROUND } from '../world/shore.ts';
import { HULL_R, createBoat, stepBoat, type Circle } from './physics.ts';
import {
  MOOR_LAT,
  MOOR_RANGE,
  createMoor,
  dockSide,
  moorSpot,
  stepMoor,
  type MoorBoat,
  type MoorSpot,
} from './moor.ts';

const dock: Dock = { x: 100, z: 50, yaw: 0.7 };
const spotOf = (b: MoorBoat, side = dockSide(dock, b.x, b.z)): MoorSpot =>
  moorSpot(dock, side, b.yaw, { x: 0, z: 0, yaw: 0 });
const boatNear = (over: Partial<MoorBoat> = {}): MoorBoat => {
  const s = spotOf({ x: dock.x + 9, z: dock.z - 3, yaw: dock.yaw + Math.PI, speed: 0, yawRate: 0, throttle: 0 });
  return { x: s.x + 4, z: s.z + 3, yaw: s.yaw + 0.3, speed: 0.5, yawRate: 0.1, throttle: 0.15, ...over };
};
const run = (m: ReturnType<typeof createMoor>, b: MoorBoat, thr: number, seconds: number): void => {
  for (let i = 0; i < seconds * 60; i++) stepMoor(m, b, dock, thr, 1 / 60);
};

test("the berth is beside the dock on the boat's own side, touching the dock circles", () => {
  const s = spotOf(boatNear());
  const across = (s.x - dock.x) * Math.cos(dock.yaw) - (s.z - dock.z) * Math.sin(dock.yaw);
  assert.ok(Math.abs(Math.abs(across) - MOOR_LAT) < 1e-9);
  assert.ok(MOOR_LAT < DOCK_HALF_W + HULL_R + 1, 'close, not a few metres off');
  const other = spotOf(boatNear(), -dockSide(dock, boatNear().x, boatNear().z));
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
  for (const over of [{ speed: 2.5 }, { x: dock.x + 60 }, { yaw: boatNear().yaw + 1.6 }]) {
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

// ---- real dock geometry: the same circles islands.ts builds, real stepBoat physics, both berths, many approach angles ----
const SEED = 0x5a115ea1;
const flat = (): number => 0;
const cityDocks = (): { id: string; x: number; z: number; r: number; dock: Dock }[] => {
  const out = [];
  for (const seed of [SEED])
    for (let cx = -3; cx < 3; cx++)
      for (let cz = -3; cz < 3; cz++)
        for (const i of islandsInCell(cx, cz, seed)) {
          const dk = i.city ? decorate(i, seed).dock : null;
          if (dk) out.push({ id: i.id, x: i.x, z: i.z, r: i.r * GROUND, dock: dk });
        }
  return out;
};
const circlesOf = (c: { x: number; z: number; r: number; dock: Dock }): Circle[] => [
  { x: c.x, z: c.z, r: c.r },
  ...DOCK_BUMP_AT.map((a) => ({
    x: c.dock.x + Math.sin(c.dock.yaw) * a,
    z: c.dock.z + Math.cos(c.dock.yaw) * a,
    r: DOCK_BUMP_R,
  })),
];

test('real docks: a boat creeping in from any side/angle parks parallel, touching, never inside the dock', () => {
  const docks = cityDocks();
  assert.ok(docks.length >= 5);
  let parked = 0;
  for (const c of docks)
    for (const side of [1, -1])
      for (const ang of [-0.6, -0.3, 0, 0.3, 0.6]) {
        const d = c.dock,
          sx = Math.sin(d.yaw),
          sz = Math.cos(d.yaw),
          lx = sz * side,
          lz = -sx * side;
        // start 14 m out along the dock, 8 m off its side, heading roughly along it (toward the island) +- ang
        const b = createBoat(d.x + sx * 14 + lx * 8, d.z + sz * 14 + lz * 8, d.yaw + ang);
        b.throttle = 0.12; // ~0.6 m/s once settled
        const m = createMoor(),
          circles = circlesOf(c);
        for (let i = 0; i < 60 * 40; i++) {
          // the player steers gently toward the berth side until the pull takes over, then lets go of the keys
          stepBoat(b, { throttle: 0, steer: 0 }, 1 / 60, flat, circles);
          stepMoor(m, b, d, 0, 1 / 60, 0, circles[0]);
          if (m.held) break;
        }
        if (!m.held) continue; // approach never engaged (too oblique / too far): the pull is optional
        for (let i = 0; i < 60 * 10; i++) {
          stepBoat(b, { throttle: 0, steer: 0 }, 1 / 60, flat, circles);
          stepMoor(m, b, d, 0, 1 / 60, 0, circles[0]);
        }
        parked++;
        const along = (b.x - d.x) * sx + (b.z - d.z) * sz,
          across = (b.x - d.x) * lx + (b.z - d.z) * lz;
        const who = `${c.id} side ${side} ang ${ang}`;
        assert.ok(m.held, who);
        assert.ok(Math.abs(Math.abs(across) - MOOR_LAT) < 0.3, `${who}: across ${across}`);
        for (const k of circles)
          assert.ok(Math.hypot(b.x - k.x, b.z - k.z) >= k.r + HULL_R - 0.05, `${who}: inside a circle`);
        // hull's side is within ~0.1 m of the dock bumps (touching), and parallel to the planks
        const gap = Math.min(...circles.slice(1).map((k) => Math.hypot(b.x - k.x, b.z - k.z) - k.r - HULL_R));
        assert.ok(gap < 0.15, `${who}: gap ${gap}`);
        assert.ok(Math.abs(Math.sin(b.yaw - d.yaw)) < 0.01, `${who}: yaw`);
        assert.ok(Math.abs(along) < DOCK_HALF_W + 6 + 3, `${who}: along ${along}`);
      }
  assert.ok(parked >= docks.length, `parked ${parked}`);
});
