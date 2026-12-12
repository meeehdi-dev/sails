/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PASS_M, SIGHT_RANGE_M, createCharting, islandById, litBetween } from './charting.ts';
import { CELL, islandsInCell, type IslandData } from './gen.ts';
import { beaconOf, lightAt, type Beacon } from './lighthouse.ts';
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
/** A world time at which the light is on. */
function litTime(): number {
  for (let t = 0; t < 100; t += 0.05) if (lightAt(beacon.char, t)) return t;
  throw new Error('never lit');
}
function darkTime(): number {
  for (let t = 0; t < 100; t += 0.05) if (!lightAt(beacon.char, t) && !litBetween(beacon.char, t - 0.5, t)) return t;
  throw new Error('never dark');
}

test('litBetween catches a flash between two checks', () => {
  const t = litTime();
  assert.ok(litBetween(beacon.char, t - 0.2, t + 0.01), 'window ending just inside a flash');
  assert.ok(litBetween(beacon.char, t - 0.01, t + 0.01), 'tiny window on the flash');
  assert.ok(litBetween(beacon.char, t - 0.3, t + 0.3));
});

test('sighted: night, in range, light seen lit; once only', () => {
  const c = createCharting(),
    x = beacon.x + SIGHT_RANGE_M * 0.6,
    z = beacon.z;
  const dark = darkTime();
  assert.equal(
    c.update(x, z, dark, 1, SEED).filter((e) => e.kind === 'sighted' && e.id === city.id).length,
    0,
    'dark moment',
  );
  const ev = c
    .update(x, z, litTime() + 100 * beacon.char.period, 1, SEED)
    .filter((e) => e.kind === 'sighted' && e.id === city.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.id, city.id);
  assert.equal(
    c
      .update(x, z, litTime() + 101 * beacon.char.period, 1, SEED)
      .filter((e) => e.kind === 'sighted' && e.id === city.id).length,
    0,
  );
});

test('sighted: not by day, not out of range, not when already known', () => {
  const t = litTime();
  const near = [beacon.x + 1000, beacon.z] as const;
  const day = createCharting();
  assert.equal(day.update(...near, t, 0.2, SEED).filter((e) => e.kind === 'sighted' && e.id === city.id).length, 0);
  const far = createCharting();
  assert.equal(
    far
      .update(beacon.x + SIGHT_RANGE_M + 200, beacon.z, t, 1, SEED)
      .filter((e) => e.kind === 'sighted' && e.id === city.id).length,
    0,
  );
  const known = createCharting();
  known.reset([city.id], []);
  assert.equal(known.update(...near, t, 1, SEED).filter((e) => e.kind === 'sighted' && e.id === city.id).length, 0);
});

test('passed: shoreline within 300 m only, once', () => {
  const c = createCharting(),
    edge = plain.r * SHORE;
  assert.equal(c.update(plain.x + edge + PASS_M + 40, plain.z, 0, 0, SEED).filter((e) => e.id === plain.id).length, 0);
  const ev = c.update(plain.x + edge + PASS_M - 10, plain.z, 1, 0, SEED).filter((e) => e.id === plain.id);
  assert.equal(ev.length, 1);
  assert.equal(ev[0]!.kind, 'passed');
  assert.equal(ev[0]!.city, false);
  assert.equal(c.update(plain.x + edge + 20, plain.z, 2, 0, SEED).filter((e) => e.id === plain.id).length, 0);
});

test('passed: the cache refreshes as the boat moves far', () => {
  const c = createCharting();
  c.update(plain.x + 3 * CELL, plain.z, 0, 0, SEED);
  const ev = c.update(plain.x + plain.r * SHORE + 100, plain.z, 1, 0, SEED);
  assert.ok(ev.some((e) => e.id === plain.id));
});

test('islandById resolves ids and rejects junk', () => {
  assert.equal(islandById(plain.id, SEED)?.x, plain.x);
  assert.equal(islandById('nope', SEED), null);
  assert.equal(islandById('999999,0,9', SEED), null);
});
