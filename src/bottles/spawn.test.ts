import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsNear } from '../world/gen.ts';
import { mulberry32 } from '../world/rng.ts';
import { SHORE } from '../world/shore.ts';
import {
  CLEAR,
  CONE,
  DIST_MAX,
  DIST_MIN,
  GAP_MAX,
  GAP_MIN,
  clearOfIslands,
  createBottleTimer,
  nearbySpot,
  placeBottle,
} from './spawn.ts';

test('a bottle comes every 600-1200 s of sailing time, not drifting time', () => {
  const rng = mulberry32(2);
  const t = createBottleTimer(rng);
  assert.ok(t.left >= GAP_MIN && t.left <= GAP_MAX);
  for (let i = 0; i < 5000; i++) assert.equal(t.step(1, 0.1), false); // drifting: nothing
  const gaps: number[] = [];
  let since = 0;
  for (let i = 0; i < 40_000; i++) {
    since++;
    if (t.step(1, 4)) {
      gaps.push(since);
      since = 0;
    }
  }
  assert.ok(gaps.length >= 30);
  assert.ok(gaps.slice(1).every((g) => g >= GAP_MIN - 1 && g <= GAP_MAX + 1));
  assert.ok(new Set(gaps).size > 5);
});

test('placement: 200-400 m away, within the cone of the heading, clear of islands, deterministic', () => {
  const rng = mulberry32(11);
  for (let n = 0; n < 150; n++) {
    const x = (rng() - 0.5) * 20000,
      z = (rng() - 0.5) * 20000,
      yaw = rng() * Math.PI * 2;
    const a = placeBottle(mulberry32(n), x, z, yaw, 99);
    const b = placeBottle(mulberry32(n), x, z, yaw, 99);
    assert.deepEqual(a, b);
    if (!a) continue;
    const d = Math.hypot(a.x - x, a.z - z);
    assert.ok(d >= DIST_MIN - 1e-6 && d <= DIST_MAX + 1e-6, `dist ${d}`);
    const off = Math.abs(Math.atan2(-(a.x - x), -(a.z - z)) - yaw);
    const wrapped = Math.min(off % (2 * Math.PI), 2 * Math.PI - (off % (2 * Math.PI)));
    assert.ok(wrapped <= CONE + 1e-6);
    for (const i of islandsNear(a.x, a.z, 500, 99, []))
      assert.ok(Math.hypot(i.x - a.x, i.z - a.z) >= i.r * SHORE + CLEAR);
  }
});

test('clearOfIslands rejects a point on an island; nearbySpot is ahead', () => {
  const i = islandsNear(0, 0, 4000, 99, [])[0]!;
  assert.equal(clearOfIslands(i.x, i.z, 99), false);
  const s = nearbySpot(0, 0, 0, 20, 5);
  assert.deepEqual([Math.round(s.x), Math.round(s.z)], [5, -20]);
});

test('retry() schedules a short 30-60 s wait', () => {
  const t = createBottleTimer(mulberry32(4));
  t.retry();
  assert.ok(t.left >= 30 && t.left <= 60);
});
