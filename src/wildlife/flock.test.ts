/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { SHORE } from '../world/shore.ts';
import { mulberry32 } from '../world/rng.ts';
import { FLOCK_CAPS, FLOCK_POOL, RING_BIRDS, createEscort, flockSite, type EscortPhase } from './flock.ts';

const islands = (seed: number) => {
  const o = [];
  for (let z = 0; z < 12; z++) for (let x = 0; x < 12; x++) o.push(...islandsInCell(x, z, seed));
  return o;
};

test('flock sites are deterministic, in range, and ~70% of islands have one', () => {
  let n = 0,
    withFlock = 0;
  for (const seed of [1, 42]) {
    for (const isl of islands(seed)) {
      n++;
      const a = flockSite(isl, seed);
      assert.deepEqual(a, flockSite(isl, seed));
      if (!a) continue;
      withFlock++;
      assert.ok(a.count >= 3 && a.count <= 9);
      assert.ok(a.radius >= isl.r * SHORE + 10 && a.radius <= isl.r * SHORE + 25);
      assert.ok(a.altitude >= 18 && a.altitude <= 30);
      assert.ok(a.dir === 1 || a.dir === -1);
      assert.ok(a.phase >= 0 && a.phase < 1);
    }
  }
  assert.ok(n > 50);
  assert.ok(withFlock / n > 0.55 && withFlock / n < 0.85, `share ${withFlock / n}`);
});

test('caps are ordered and pool covers the high tier', () => {
  assert.equal(FLOCK_POOL, 6 * 9 + FLOCK_CAPS.high.escort[1] + RING_BIRDS);
  assert.ok(FLOCK_CAPS.low.flocks < FLOCK_CAPS.medium.flocks && FLOCK_CAPS.medium.flocks < FLOCK_CAPS.high.flocks);
});

/** Run the escort; returns visit start/end times and the phase log. */
function run(seconds: number, day: (t: number) => boolean, seed = 7) {
  const e = createEscort(mulberry32(seed));
  const starts: number[] = [],
    ends: number[] = [];
  let prev: EscortPhase = 'away';
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    const p = e.step(dt, day(t));
    if (prev === 'away' && p !== 'away') starts.push(t);
    if (prev !== 'away' && p === 'away') ends.push(t);
    prev = p;
  }
  return { starts, ends };
}

test('an hour of daylight gives a sane number of visits, gaps >= 60 s', () => {
  for (const seed of [1, 2, 3]) {
    const { starts, ends } = run(3600, () => true, seed);
    assert.ok(starts[0]! >= 15 && starts[0]! <= 31);
    assert.ok(starts.length >= 15 && starts.length <= 32, `visits ${starts.length}`);
    for (let i = 1; i < starts.length; i++) assert.ok(starts[i]! - ends[i - 1]! >= 60 - 0.1);
  }
});

test('no visits at night, and the gap timer pauses', () => {
  assert.equal(run(1000, () => false).starts.length, 0);
  // 100 s of night first must not eat into the first gap (<= 30 s)
  const { starts } = run(200, (t) => t >= 100);
  assert.ok(starts[0]! >= 115 - 0.1);
});

test('night during a visit leaves at once; force() joins immediately', () => {
  const e = createEscort(mulberry32(1), 0);
  assert.equal(e.step(0.1, true), 'join');
  assert.equal(e.step(0.1, false), 'leave');
  e.step(11, false);
  assert.equal(e.step(0.1, false), 'away');
  e.force();
  assert.equal(e.step(0.01, true), 'join');
});
