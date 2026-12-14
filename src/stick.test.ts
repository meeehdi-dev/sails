/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waveHeight } from './ocean/waves.ts';
import { createBoat, stepBoat } from './boat/physics.ts';
import { stickHeading, stickVector, steerToward, throttleToward, type StickVec } from './stick.ts';

const near = (a: number, b: number, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} vs ${b}`);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const vec = (dx: number, dy: number): StickVec => {
  const o = { x: 0, y: 0, mag: 0 };
  stickVector(dx, dy, 10, o);
  return o;
};

test('stickVector: centre and dead zone give 0', () => {
  assert.deepEqual(vec(0, 0), { x: 0, y: 0, mag: 0 });
  assert.deepEqual(vec(1, 1), { x: 0, y: 0, mag: 0 });
});

test('stickVector: beyond the radius clamps to mag 1, same direction', () => {
  const v = vec(0, -50);
  near(v.mag, 1);
  near(v.x, 0);
  near(v.y, -1);
  const d = vec(30, 30);
  near(d.mag, 1);
  near(d.x, Math.SQRT1_2);
  near(d.y, Math.SQRT1_2);
});

test('stickHeading: up 0, right -pi/2, down +-pi, view offset adds', () => {
  near(stickHeading(0, -1, 0), 0);
  near(stickHeading(1, 0, 0), -Math.PI / 2);
  near(Math.abs(stickHeading(0, 1, 0)), Math.PI);
  near(stickHeading(0, -1, 0.5), 0.5);
});

test('steerToward: sign, wrap and clamp', () => {
  assert.ok(steerToward(0.2, 0) > 0);
  assert.ok(steerToward(-0.2, 0) < 0);
  const w = steerToward(3.1, -3.1); // short way is through +-pi: negative
  assert.ok(w < 0 && Math.abs(w) < 0.5, `${w}`);
  assert.equal(steerToward(3, 0), 1);
  assert.equal(steerToward(-3, 0), -1);
});

test('throttleToward: zero at want, sign, clamp', () => {
  assert.equal(throttleToward(0.5, 0.5), 0);
  assert.ok(throttleToward(0.6, 0.5) > 0);
  assert.ok(throttleToward(0.4, 0.5) < 0);
  assert.equal(throttleToward(1, 0), 1);
  assert.equal(throttleToward(0, 1), -1);
});

test('closed loop: boat settles on the target heading and throttle', () => {
  const s = createBoat(0, 0, 0);
  const target = Math.PI / 2;
  let over = 0;
  for (let i = 0; i < 60 * 20; i++) {
    stepBoat(s, { throttle: throttleToward(1, s.throttle), steer: steerToward(target, s.yaw) }, 1 / 60, waveHeight);
    over = Math.max(over, s.yaw - target);
  }
  assert.ok(Math.abs(wrap(target - s.yaw)) < 0.1, `yaw ${s.yaw}`);
  assert.ok(over < 0.35, `overshoot ${over}`);
  assert.ok(s.throttle > 0.9, `throttle ${s.throttle}`);
});
