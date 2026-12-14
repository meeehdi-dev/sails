/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GRASS, PALM_MAX_D, PALM_SPACING, decorate, dockBearing, inDock } from './decor.ts';
import { themeOf, THEMES } from './themes.ts';
import { islandsInCell, type IslandData } from './gen.ts';
import { GROUND, MAX_RHO, SAND_TOP, SHORE, groundY, shoreScale, shoreY } from './shore.ts';
import { nearestIsland, setLiveIslands } from './query.ts';
import type { NearestIsland } from './state.ts';

const sample = (n: number, seed = 1): IslandData[] => {
  const out: IslandData[] = [];
  for (let c = 0; out.length < n; c++) out.push(...islandsInCell(c % 300, Math.floor(c / 300) + 5, seed));
  return out.slice(0, n);
};
const islands = sample(1000);

test('decorate is deterministic and depends on the seed', () => {
  const i = islands[3]!;
  assert.deepEqual(decorate(i, 5), decorate(i, 5));
  assert.ok(islands.some((d) => JSON.stringify(decorate(d, 5)) !== JSON.stringify(decorate(d, 6))));
});

test('palms stand on land, keep spacing, and stay off the dock and the cliff', () => {
  let docks = 0,
    cliffs = 0;
  for (const i of islands) {
    const d = decorate(i, 9);
    if (d.dock) docks++;
    if (d.cliff) cliffs++;
    assert.ok(d.palms.length <= 12);
    if (!d.hasTrees) assert.equal(d.palms.length, 0);
    d.palms.forEach((p, k) => {
      const dist = Math.hypot(p.x - i.x, p.z - i.z) / i.r;
      assert.ok(dist >= GRASS && dist <= PALM_MAX_D, `palm at ${dist} r`);
      assert.ok(p.scale >= 0.7 && p.scale <= 1.2);
      assert.ok(!inDock(d.dock, p.x, p.z));
      for (let j = 0; j < k; j++) assert.ok(Math.hypot(p.x - d.palms[j]!.x, p.z - d.palms[j]!.z) >= PALM_SPACING);
    });
    d.rocks.forEach((p) => {
      const q = Math.hypot(p.x - i.x, p.z - i.z) / (i.r * SHORE);
      assert.ok(q >= 0.85 && q <= 1.7, `rock at ${q} R`);
    });
    assert.ok(d.rocks.length <= 3 && (d.rocks.length >= 1 || i.form !== 'single')); // a squeezed sister lobe may lose all its rocks
  }
  assert.ok(docks > 0 && cliffs > 0, `docks ${docks}, cliffs ${cliffs}`);
});

test('hasTrees is ~55% on islands with r >= 10', () => {
  const big = islands.filter((i) => i.r >= 10);
  const f = big.filter((i) => decorate(i, 2).hasTrees).length / big.length;
  assert.ok(f > 0.45 && f < 0.65, `${f}`);
});

test('nearestIsland: shore point on the circle, correct distance, range cut-off', () => {
  setLiveIslands([
    { x: 100, z: 0, r: 10, hasTrees: true, treesX: 101, treesZ: 2 },
    { x: 0, z: 300, r: 8, hasTrees: false, treesX: 0, treesZ: 300 },
  ]);
  const o = {} as NearestIsland;
  assert.ok(nearestIsland(30, 40, o));
  assert.equal(o.centerX, 100);
  assert.ok(Math.abs(o.dist - (Math.hypot(70, 40) - 10 * SHORE)) < 1e-9);
  assert.ok(Math.abs(Math.hypot(o.shoreX - 100, o.shoreZ) - 10 * SHORE) < 1e-9);
  assert.ok(o.hasTrees && o.treesX === 101);
  assert.ok(nearestIsland(100 + 10 * SHORE - 1, 3, o) && o.dist === 0);
  assert.equal(nearestIsland(5000, 5000, o), false);
  setLiveIslands([]);
});

test('shoreY: plateau, gentle dry beach, waterline at SHORE, short swash strip, steep drop, deep below the seabed', () => {
  assert.equal(shoreY(0.3 * SHORE), SAND_TOP);
  assert.ok(Math.abs(shoreY(SHORE)) < 1e-9);
  // dry beach: 1:15..1:30 for r = 15 (R = 34.5 m)
  const run = (1 - 0.5) * SHORE * 15,
    slope = run / SAND_TOP;
  assert.ok(slope > 15 && slope < 30, `beach 1:${slope}`);
  // swash strip: still shallow just past the waterline, but deeper than the hull (~2 m) within ~5 m on a medium island
  const R = SHORE * 15,
    at = (m: number): number => shoreY((R + m) / 15);
  assert.ok(at(1) > -0.5 && at(1) < 0, `${at(1)}`);
  assert.ok(at(5) < -2, `${at(5)}`);
  assert.ok(shoreY(MAX_RHO) <= -12);
  for (let q = 0.02; q <= MAX_RHO; q += 0.02) assert.ok(shoreY(q) <= shoreY(q - 0.02) + 1e-9); // monotonic: no hidden sandbars
  // the boat grounds right at the end of the strip (within ~3 m of the waterline)
  assert.ok(GROUND > SHORE && (GROUND - SHORE) * 15 < 3, `${GROUND}`);
});

test('shoreline wobble stays within 11% and groundY is continuous with shoreY', () => {
  for (let a = 0; a < 6.3; a += 0.1) assert.ok(Math.abs(shoreScale(10, 20, a) - 1) <= 0.11);
  assert.ok(Math.abs(groundY(0, 0, 10, 0, 0) - SAND_TOP) < 1e-9);
  assert.ok(Math.abs(groundY(0, 0, 10, 10 * SHORE * 1.6, 0) - shoreY(1.6 * SHORE)) < 3);
});

test('city islands always have a dock; palm-less themes drop their palms', () => {
  const cities = islands.filter((i) => i.city);
  assert.ok(cities.length > 0);
  for (const i of cities) {
    const d = decorate(i, 4);
    assert.ok(d.dock);
    if (!THEMES[themeOf(i, 4).id].palms) assert.equal(d.palms.length, 0);
  }
  assert.ok(
    cities.some((i) => decorate(i, 4).palms.length > 0),
    'palm themes keep palms',
  );
});

test('dockBearing replays the bearing decorate puts the dock at', () => {
  for (const i of islands.filter((d) => d.city).slice(0, 50)) {
    const d = decorate(i, 4).dock!,
      a = dockBearing(i.x, i.z, 4);
    // the dock sits on the shoreline at that bearing (wobble scales only the distance)
    assert.ok(
      Math.abs(
        Math.atan2(Math.sin(Math.atan2(d.z - i.z, d.x - i.x) - a), Math.cos(Math.atan2(d.z - i.z, d.x - i.x) - a)),
      ) < 1e-9,
    );
  }
});
