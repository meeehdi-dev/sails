/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bumpBoats, OTHER_R, type Hull } from './bump.ts';
import { HULL_R, createBoat, stepBoat } from './physics.ts';

const flat = (): number => 0;
const other: Hull = { x: 0, z: 0, yaw: 0 };

test('a boat sailing into a parked one is eased out, slowed, and never passes through', () => {
  const b = createBoat(0.3, 30, 0); // heading -z toward the other boat, slightly off its axis
  b.throttle = 1;
  b.speed = 5;
  let minD = Infinity,
    slowest = b.speed;
  for (let i = 0; i < 60 * 12; i++) {
    stepBoat(b, { throttle: 0, steer: 0 }, 1 / 60, flat);
    bumpBoats(b, [other], 1, 1 / 60);
    minD = Math.min(minD, Math.hypot(b.x, b.z));
    slowest = Math.min(slowest, b.speed);
  }
  assert.ok(minD > 1.5, `closest ${minD}`);
  assert.ok(slowest < 5);
});

test('overlapping from the side is pushed out along the normal; far boats are untouched; deterministic', () => {
  const a = createBoat(HULL_R + OTHER_R - 0.5, 0.2, 0),
    c = createBoat(20, 20, 0);
  const before = { ...c };
  bumpBoats(a, [other], 1, 1 / 60);
  assert.ok(a.x > HULL_R + OTHER_R - 0.5);
  assert.equal(bumpBoats(c, [other], 1, 1 / 60), 0);
  assert.deepEqual(c, before);
  const d = createBoat(HULL_R + OTHER_R - 0.5, 0.2, 0);
  bumpBoats(d, [other], 1, 1 / 60);
  assert.deepEqual(a, d);
});

test('the capsule covers the whole hull length, and n limits the list', () => {
  const bow = createBoat(0, -1.1 - 1.5, 0); // beyond the bow end, inside reach
  bumpBoats(bow, [other], 1, 1 / 60);
  assert.ok(bow.z < -1.1 - 1.5, 'pushed out');
  const none = createBoat(0, 0.5, 0);
  const nz = none.z;
  assert.equal(bumpBoats(none, [other], 0, 1 / 60), 0);
  assert.equal(none.z, nz);
});

test('closing in returns the closing speed; a stationary overlap returns 0', () => {
  const b = createBoat(0, 3, 0);
  b.speed = 4; // heading -z straight at the other boat's stern
  const v = bumpBoats(b, [other], 1, 1 / 60);
  assert.ok(v > 3.5 && v <= 4, `closing ${v}`);
  const still = createBoat(HULL_R + OTHER_R - 0.5, 0.2, 0);
  assert.equal(bumpBoats(still, [other], 1, 1 / 60), 0);
});
