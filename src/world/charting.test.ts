/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PASS_M, SIGHT_RANGE_M, createCharting, islandById, seenBetween } from './charting.ts';
import { CELL, islandsInCell, type IslandData } from './gen.ts';
import { beaconOf, type Beacon } from './lighthouse.ts';
import { SHORE } from './shore.ts';

const SEED = 7;
function find(city: boolean): IslandData {
  for (let cz = 3; cz < 40; cz++)
    for (let cx = 3; cx < 40; cx++) {
      const i = islandsInCell(cx, cz, SEED).find((o) => o.city === city);
      if (i) return i;
    }
  throw new Error('none');
}
const city = find(true),
  plain = find(false),
  beacon = beaconOf(city, SEED) as Beacon;
const VIEW = 900;
/** A world time at which the beam points along +x (at a viewer east of the lamp), and one half a turn later. */
const seenTime = (): number => {
  const k = (((0 - beacon.phase) / (Math.PI * 2)) * beacon.period) % beacon.period;
  return ((k + beacon.period) % beacon.period) + 100 * beacon.period;
};
const darkTime = (): number => seenTime() + beacon.period / 2;
const sightedOf = (
  c: ReturnType<typeof createCharting>,
  x: number,
  z: number,
  t: number,
  night = 1,
  fogExt = 0,
): number =>
  c.update(x, z, t, night, SEED, null, fogExt).filter((e) => e.kind === 'sighted' && e.id === city.id).length;

test('seenBetween catches a sweep between two checks', () => {
  const t = seenTime(),
    x = beacon.x + VIEW;
  assert.ok(seenBetween(beacon, t - 0.2, t + 0.01, x, beacon.z));
  assert.ok(!seenBetween(beacon, darkTime() - 0.1, darkTime(), x, beacon.z));
});

test('sighted: night, in range, beam swept over you; once only', () => {
  const c = createCharting(),
    x = beacon.x + VIEW,
    z = beacon.z;
  assert.equal(sightedOf(c, x, z, darkTime()), 0, 'beam pointing away');
  assert.equal(sightedOf(c, x, z, seenTime()), 1);
  assert.equal(sightedOf(c, x, z, seenTime() + beacon.period), 0);
});

test('sighted: not by day, not out of range, not when already known', () => {
  const t = seenTime(),
    x = beacon.x + VIEW;
  assert.equal(sightedOf(createCharting(), x, beacon.z, t, 0.2), 0);
  assert.equal(sightedOf(createCharting(), beacon.x + beacon.range + 50, beacon.z, t), 0);
  assert.ok(beacon.range <= SIGHT_RANGE_M);
  const known = createCharting();
  known.reset([city.id], []);
  assert.equal(sightedOf(known, x, beacon.z, t), 0);
});

test('passed: shoreline within PASS_M only, once', () => {
  const c = createCharting(),
    edge = plain.r * SHORE;
  assert.equal(c.update(plain.x + edge + PASS_M + 40, plain.z, 0, 0, SEED).filter((e) => e.id === plain.id).length, 0);
  const ev = c.update(plain.x + edge + PASS_M - 5, plain.z, 1, 0, SEED).filter((e) => e.id === plain.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.kind, 'passed');
  assert.equal(ev[0]!.city, false);
  assert.equal(c.update(plain.x + edge + 10, plain.z, 2, 0, SEED).filter((e) => e.id === plain.id).length, 0);
});

test('passed: the cache refreshes as the boat moves far', () => {
  const c = createCharting();
  c.update(plain.x + 3 * CELL, plain.z, 0, 0, SEED);
  const ev = c.update(plain.x + plain.r * SHORE + PASS_M / 2, plain.z, 1, 0, SEED);
  assert.ok(ev.some((e) => e.id === plain.id));
});

test('islandById resolves ids and rejects junk', () => {
  assert.equal(islandById(plain.id, SEED)?.x, plain.x);
  assert.equal(islandById('nope', SEED), null);
  assert.equal(islandById('999999,0,9', SEED), null);
});

test('sighted: a light lost in the fog is not sighted', () => {
  const x = beacon.x + VIEW;
  assert.equal(sightedOf(createCharting(), x, beacon.z, seenTime(), 1, 0.01), 0, 'exp(-9) < threshold');
  assert.equal(sightedOf(createCharting(), x, beacon.z, seenTime(), 1, 0.001), 1, 'exp(-0.9) is visible');
});
