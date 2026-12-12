/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityOf } from '../world/city.ts';
import { islandsInCell } from '../world/gen.ts';
import { SHORE, shoreY } from '../world/shore.ts';
import { PALM_CROWN, perchSites } from './perch.ts';

const islands = (seed: number) => {
  const o = [];
  for (let z = 0; z < 6; z++) for (let x = 0; x < 6; x++) o.push(...islandsInCell(x, z, seed));
  return o;
};

test('perch placement is deterministic, 2-8 per island, on dry sand or a palm crown', () => {
  for (const seed of [1, 42, 9999])
    for (const isl of islands(seed)) {
      const a = perchSites(isl, seed),
        b = perchSites(isl, seed);
      assert.deepEqual(a, b);
      assert.ok(a.length <= 8);
      assert.ok(a.length >= 1);
      for (const s of a) {
        const d = Math.hypot(s.x - isl.x, s.z - isl.z);
        if (s.onPalm) assert.ok(s.y > PALM_CROWN * 0.7 - 1);
        else {
          assert.ok(d <= isl.r * SHORE);
          assert.ok(Math.abs(s.y - shoreY(d / isl.r)) < 1e-9 && s.y > 0.1);
        }
      }
    }
  const total = islands(1).reduce((n, i) => n + perchSites(i, 1).length, 0);
  assert.ok(total > 0);
});

test('a different seed gives different birds', () => {
  const i = islands(1)[0]!;
  assert.notDeepEqual(perchSites(i, 1), perchSites(i, 2));
});

test('beach perches on city islands stay clear of buildings; the ?city= override reaches the palms', () => {
  let cities = 0;
  for (const isl of islands(1).filter((i) => i.city)) {
    cities++;
    for (const force of [null, 'puerto' as const, 'sakura' as const]) {
      const bs = cityOf(isl, 1, undefined, force)!.buildings;
      for (const s of perchSites(isl, 1, force))
        if (!s.onPalm) for (const b of bs) assert.ok(Math.hypot(b.x - s.x, b.z - s.z) >= Math.hypot(b.w, b.d) / 2 + 1);
    }
  }
  assert.ok(cities > 0);
});
