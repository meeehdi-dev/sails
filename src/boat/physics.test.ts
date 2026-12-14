/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waveHeight } from '../ocean/waves.ts';
import { windAt, windWeather, type Wind } from '../world/wind.ts';
import { HULL_R, MAX_SPEED, REVERSE, createBoat, stepBoat } from './physics.ts';

const DT = 1 / 60;
const run = (
  n: number,
  input: { throttle: number; steer: number },
  setup?: (b: ReturnType<typeof createBoat>) => void,
) => {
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
  const b = run(60 * 20, { throttle: 0, steer: 0 }, (s) => {
    s.speed = 6;
    s.throttle = 0;
  });
  assert.ok(Math.abs(b.speed) < 0.05, `speed ${b.speed}`);
});

test('holding S goes slowly in reverse and stops at the reverse limit', () => {
  const b = run(60 * 30, { throttle: -1, steer: 0 }, (s) => {
    s.speed = 6;
    s.throttle = 1;
  });
  assert.equal(b.throttle, REVERSE);
  assert.ok(b.speed < -1 && b.speed > -2, `speed ${b.speed}`);
});

test('steering left (+) increases yaw, right (-) decreases it', () => {
  const l = run(300, { throttle: 0, steer: 1 }, (s) => {
    s.speed = 4;
  });
  const r = run(300, { throttle: 0, steer: -1 }, (s) => {
    s.speed = 4;
  });
  assert.ok(l.yaw > 0.7 + 0.05);
  assert.ok(r.yaw < 0.7 - 0.05);
});

test('island: a boat driven straight at it never ends up inside, and slides along an angled approach', () => {
  const isl = [{ x: 0, z: -100, r: 20 }];
  const min = 20 + HULL_R;
  const head = createBoat(0, 0, 0);
  head.throttle = 1;
  let closest = Infinity;
  for (let i = 0; i < 60 * 60; i++) {
    stepBoat(head, { throttle: 1, steer: 0 }, DT, waveHeight, isl);
    closest = Math.min(closest, Math.hypot(head.x, head.z + 100));
    assert.ok(Math.hypot(head.x, head.z + 100) >= min - 1e-9);
  }
  assert.ok(closest < min + 0.01, 'reached the shore');

  const side = createBoat(15, 0, 0); // aims past the centre: grazes the shore
  side.throttle = 1;
  let minD = Infinity;
  for (let i = 0; i < 60 * 90; i++) {
    stepBoat(side, { throttle: 1, steer: 0 }, DT, waveHeight, isl);
    minD = Math.min(minD, Math.hypot(side.x, side.z + 100));
    assert.ok(Math.hypot(side.x, side.z + 100) >= min - 1e-9);
  }
  assert.ok(minD < min + 0.01, 'touched the shore');
  assert.ok(Math.abs(side.x) > min + 20, `slid past the island, x=${side.x}`);
  assert.ok(side.speed > 1, `kept some speed, ${side.speed}`);
});

test('wind: following it is faster than sailing against it; upwind is never below cruise', () => {
  // wind blows toward angle ~0.6 (x/z); forward is (-sin yaw, -cos yaw)
  const sail = (yaw: number) => {
    const b = createBoat(0, 0, yaw);
    b.throttle = 1;
    b.speed = 7.5;
    for (let i = 0; i < 60 * 120; i++) stepBoat(b, { throttle: 0, steer: 0 }, DT, () => 0);
    windAt(b.worldSec, w);
    return b.speed;
  };
  const w: Wind = { x: 0, z: 0, strength: 0 };
  const down = sail(Math.PI / 2 - 0.6 + Math.PI), // heading = wind direction at t~0
    up = sail(Math.PI / 2 - 0.6);
  assert.ok(down > up + 0.3, `down ${down} up ${up}`);
  assert.ok(up > 7.4, `upwind ${up}`);
  assert.ok(down <= MAX_SPEED + 1e-6);
  // dead downwind (yaw aimed along the wind at t~0, wind slowly drifting) adds ~strength * cruise
  assert.ok(w.strength > 0.2, `strength ${w.strength}`);
  assert.ok(Math.abs(down / up - (1 + w.strength)) < 0.1, `down ${down} up ${up} strength ${w.strength}`);
});

test('wind follows worldSec, not the local sim time', () => {
  const sail = (worldSec: number) => {
    const b = createBoat(0, 0, 0);
    b.throttle = 1;
    b.worldSec = worldSec;
    for (let i = 0; i < 600; i++) stepBoat(b, { throttle: 0, steer: 0 }, DT, () => 0);
    return b;
  };
  assert.deepEqual(sail(5000), sail(5000));
  assert.notEqual(sail(0).sailPhi, sail(5000).sailPhi);
});

test('calm: cruises at 7.5 m/s with the sail centred and slack', () => {
  windWeather.cap = 0;
  try {
    const b = run(60 * 30, { throttle: 1, steer: 0 }, (s) => {
      s.throttle = 1;
    });
    assert.ok(Math.abs(b.speed - 7.5) < 0.2, `speed ${b.speed}`);
    assert.ok(Math.abs(b.belly) < 0.05, `belly ${b.belly}`);
    assert.ok(Math.abs(b.sailPhi) < 0.05, `sailPhi ${b.sailPhi}`);
  } finally {
    windWeather.cap = 1;
  }
});

test('island impact speed: head-on ≈ speed, grazing is much less, no contact is 0', () => {
  const isl = [{ x: 0, z: 0, r: 10 }];
  const run = (x: number, z: number, yaw: number): number => {
    const b = createBoat(x, z, yaw);
    b.throttle = 0.5;
    b.speed = 5;
    return stepBoat(b, { throttle: 0, steer: 0 }, 1 / 60, () => 0, isl);
  };
  const head = run(0, 10 + HULL_R + 0.02, 0); // heading -z straight at the shore
  assert.ok(head > 4.5 && head < 5.5, `head-on ${head}`);
  const graze = run(10 + HULL_R - 0.01, 0, 0.17); // in contact, heading -z angled slightly inward
  assert.ok(graze > 0 && graze < head * 0.2, `graze ${graze}`);
  assert.equal(run(0, 100, 0), 0);
});
