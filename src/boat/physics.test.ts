/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waveHeight } from '../ocean/waves.ts';
import { alongWind, windAt, windWeather, type Wind } from '../world/wind.ts';
import { HULL_R, MAX_SPEED, REVERSE, createBoat, sailDrive, settleSails, stepBoat, trimTarget } from './physics.ts';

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

const w: Wind = { x: 0, z: 0, strength: 0 };
/** Settle at full throttle with the given yaw (and rig type); returns speed plus the wind/drive at the end. */
const settle = (yaw: number, sails: boolean) => {
  const b = createBoat(0, 0, yaw);
  b.sails = sails;
  b.throttle = 1;
  b.hoist = 1;
  b.speed = 7.5;
  for (let i = 0; i < 60 * 120; i++) stepBoat(b, { throttle: 0, steer: 0 }, DT, () => 0);
  windAt(b.worldSec, w);
  return { speed: b.speed, strength: w.strength, along: alongWind(b.yaw, w) };
};
// wind blows toward angle ~0.6 (x/z); forward is (-sin yaw, -cos yaw)
const DOWN = Math.PI / 2 - 0.6 + Math.PI,
  UP = Math.PI / 2 - 0.6,
  BEAM = Math.PI / 2 - 0.6 + Math.PI / 2;

test('sailDrive shape: broad reach peaks, never above 1, irons is mildly negative', () => {
  let best = -Infinity,
    bestAlong = 0;
  for (let a = -1; a <= 1.0001; a += 0.01) {
    const d = sailDrive(a);
    assert.ok(d <= 1 + 1e-9, `drive ${d} at ${a}`);
    if (d > best) {
      best = d;
      bestAlong = a;
    }
  }
  assert.ok(Math.abs(bestAlong - 0.4) < 0.05, `peak at ${bestAlong}`);
  assert.ok(sailDrive(-1) > -0.35 && sailDrive(-1) < 0);
  assert.ok(Math.abs(sailDrive(0)) > 0.8 && sailDrive(0) > sailDrive(1));
});

test('wind (sails): in irons is slower than cruise but at least 0.7x; beam beats upwind and dead downwind', () => {
  const up = settle(UP, true),
    down = settle(DOWN, true),
    beam = settle(BEAM, true);
  assert.ok(up.speed < 7.5 && up.speed >= 0.7 * 7.5, `upwind ${up.speed}`);
  assert.ok(beam.speed > up.speed && beam.speed > down.speed, `beam ${beam.speed} up ${up.speed} down ${down.speed}`);
  assert.ok(down.speed <= MAX_SPEED + 1e-6 && beam.speed <= MAX_SPEED + 1e-6);
  assert.ok(down.strength > 0.2, `strength ${down.strength}`);
  const pred = (r: { strength: number; along: number }) => 1 + r.strength * sailDrive(r.along);
  assert.ok(Math.abs(down.speed / up.speed - pred(down) / pred(up)) < 0.1, `down ${down.speed} up ${up.speed}`);
});

test('sails=false (motor boats) keep the old rule: cruise upwind, +strength downwind', () => {
  const up = settle(UP, false),
    down = settle(DOWN, false);
  assert.ok(up.speed > 7.4, `upwind ${up.speed}`);
  assert.ok(down.speed > up.speed + 0.3 && down.speed <= MAX_SPEED + 1e-6);
  assert.ok(Math.abs(down.speed / up.speed - (1 + down.strength)) < 0.1);
  windWeather.cap = 0;
  try {
    const speeds = [0, 1, 2, 3, 4].map((y) => settle(y, false).speed);
    // 0.1: turn cost from the built-in steer wobble
    for (const v of speeds) assert.ok(Math.abs(v - 7.5) < 0.1, `calm speed ${v}`);
  } finally {
    windWeather.cap = 1;
  }
});

test('hoist: 0 at throttle 0 and in reverse, 1 at full throttle', () => {
  const h = (throttle: number) =>
    run(60 * 30, { throttle: 0, steer: 0 }, (s) => {
      s.throttle = throttle;
      s.hoist = 0.5;
    }).hoist;
  assert.ok(h(0) < 0.01, `idle ${h(0)}`);
  assert.ok(h(REVERSE) < 0.01, `reverse ${h(REVERSE)}`);
  assert.ok(h(1) > 0.99, `full ${h(1)}`);
});

test('hoist follows the throttle linearly and drops from 1 to 0 at a constant rate', () => {
  const half = run(60 * 10, { throttle: 0, steer: 0 }, (s) => {
    s.throttle = 0.5;
  });
  assert.ok(Math.abs(half.hoist - 0.5) < 1e-9, `half ${half.hoist}`);
  const drop = run(80, { throttle: 0, steer: 0 }, (s) => {
    s.hoist = 1;
  });
  assert.equal(drop.hoist, 0);
});

test('turning costs speed', () => {
  const go = (steer: number) => {
    const b = createBoat(0, 0, 0);
    b.speed = 5;
    b.throttle = 0.7;
    for (let i = 0; i < 240; i++) stepBoat(b, { throttle: 0, steer }, DT, () => 0); // flat sea: no surf noise
    return b.speed;
  };
  assert.ok(go(1) < go(0) - 0.05, `${go(1)} vs ${go(0)}`);
});

test('surfing: a boat on a downhill slope ends up faster than on an uphill one', () => {
  const go = (slope: number) => {
    const b = createBoat(0, 0, 0);
    b.speed = 4;
    b.throttle = 0.5;
    for (let i = 0; i < 180; i++) stepBoat(b, { throttle: 0, steer: 0 }, DT, (_x, z) => slope * z); // + slope: bow (-z) is lower
    return b.speed;
  };
  assert.ok(go(0.2) > go(-0.2) + 0.1, `${go(0.2)} vs ${go(-0.2)}`);
});

test('sideslip: a hard turn kicks slip out, the keel kills it, and it is deterministic', () => {
  const a = run(120, { throttle: 0, steer: 1 }, (s) => {
    s.speed = 6;
    s.throttle = 0.8;
  });
  assert.ok(Math.abs(a.slip) > 0.05, `slip ${a.slip}`);
  const b = run(60 * 5, { throttle: 0, steer: 0 }, (s) => {
    s.slip = a.slip;
    s.steer = 0;
    s.speed = 6;
    s.throttle = 0.8;
  });
  assert.ok(Math.abs(b.slip) < 0.05, `decayed ${b.slip}`);
});

test('trimTarget: leeward side, grows close-hauled < beam < run, keeps side near a dead run', () => {
  const ang = (a: number, sgn: number, cur?: number) => trimTarget(sgn * Math.sin(a), Math.cos(a), cur);
  const close = ang(0.3, 1),
    beam = ang(Math.PI / 2, 1),
    runA = ang(Math.PI * 0.95, 1);
  assert.ok(close > 0 && close < beam && beam < runA, `${close} ${beam} ${runA}`);
  assert.ok(Math.abs(close - 0.2) < 0.1 && Math.abs(beam - 0.8) < 0.1 && Math.abs(runA - 1.4) < 0.15);
  assert.equal(ang(1.2, -1), -ang(1.2, 1));
  assert.ok(trimTarget(0.01, -1, -0.5) < 0 && trimTarget(-0.01, -1, 0.5) > 0, 'hysteresis');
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

test('settleSails matches what stepBoat converges to', () => {
  windWeather.cap = 1;
  for (const [yaw, throttle, ws] of [
    [0.4, 1, 5000],
    [-2.3, 0.5, 123],
    [1.1, 0, 777],
  ] as const) {
    const a = createBoat(0, 0, yaw),
      b = createBoat(0, 0, yaw);
    for (const s of [a, b]) {
      s.throttle = throttle;
      s.worldSec = ws;
    }
    settleSails(a);
    for (let i = 0; i < 60 * 30; i++) stepBoat(b, { throttle: 0, steer: 0 }, DT, () => 0);
    assert.ok(Math.abs(a.sailPhi - b.sailPhi) < 0.1, `phi ${a.sailPhi} vs ${b.sailPhi}`);
    assert.ok(Math.abs(a.hoist - b.hoist) < 0.01, `hoist ${a.hoist} vs ${b.hoist}`);
  }
});

test('speed response is asymmetric: closing the same gap downward is faster than upward', () => {
  windWeather.cap = 0; // calm: target speed is exactly throttle * CRUISE
  try {
    const time = (from: number) => {
      const b = createBoat(0, 0, 0);
      b.sails = false;
      b.throttle = 0.5;
      b.speed = from;
      let n = 0;
      while (Math.abs(b.speed - 3.75) > 0.3 && n < 60 * 60) {
        stepBoat(b, { throttle: 0, steer: 0 }, DT, () => 0);
        n++;
      }
      return n;
    };
    const down = time(5.25),
      up = time(2.25);
    assert.ok(down < up * 0.8, `down ${down} up ${up}`);
  } finally {
    windWeather.cap = 1;
  }
});

test('anchor: stops, drops the sail, steer is ignored, bow swings into the wind', () => {
  windWeather.cap = 1;
  const hold = (steer: number, n: number) =>
    run(n, { throttle: 0, steer }, (s) => {
      s.anchored = true;
      s.speed = 7;
      s.throttle = 1;
      s.hoist = 1;
      s.worldSec = 5000;
    });
  const b = hold(0, 60 * 5);
  assert.ok(Math.abs(b.speed) < 0.3, `speed ${b.speed}`);
  assert.equal(b.throttle, 0);
  assert.equal(hold(0, 60 * 3).hoist, 0);
  const a = hold(0, 60 * 20),
    c = hold(1, 60 * 20);
  assert.equal(a.yaw, c.yaw);
  const long = hold(1, 60 * 60);
  windAt(long.worldSec, w);
  assert.ok(w.strength > 0.2, `strength ${w.strength}`);
  assert.ok(alongWind(long.yaw, w) < -0.95, `along ${alongWind(long.yaw, w)}`);
});

test('anchor: throttle input raises it', () => {
  const b = createBoat();
  b.anchored = true;
  stepBoat(b, { throttle: 0, steer: 0 }, DT, () => 0);
  assert.equal(b.anchored, true);
  stepBoat(b, { throttle: 1, steer: 0 }, DT, () => 0);
  assert.equal(b.anchored, false);
  assert.ok(b.throttle > 0);
});
