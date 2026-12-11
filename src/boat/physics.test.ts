/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waveHeight } from '../ocean/waves.ts';
import { createBoat, stepBoat } from './physics.ts';

const DT = 1 / 60;
const run = (n: number, input: { throttle: number; steer: number }, setup?: (b: ReturnType<typeof createBoat>) => void) => {
  const b = createBoat(3, -4, 0.7);
  setup?.(b);
  for (let i = 0; i < n; i++) stepBoat(b, input, DT, waveHeight);
  return b;
};

test('deterministic: same inputs give identical state after 600 steps', () => {
  const a = run(600, { throttle: 1, steer: 0.5 });
  const b = run(600, { throttle: 1, steer: 0.5 });
  assert.deepEqual(a, b);
});

test('throttle 0 decays speed toward 0', () => {
  const b = run(60 * 20, { throttle: -1, steer: 0 }, (s) => { s.speed = 6; s.throttle = 1; });
  assert.equal(b.throttle, 0);
  assert.ok(b.speed < 0.05, `speed ${b.speed}`);
});

test('steering left (+) increases yaw, right (-) decreases it', () => {
  const l = run(300, { throttle: 0, steer: 1 }, (s) => { s.speed = 4; });
  const r = run(300, { throttle: 0, steer: -1 }, (s) => { s.speed = 4; });
  assert.ok(l.yaw > 0.7 + 0.05);
  assert.ok(r.yaw < 0.7 - 0.05);
});
