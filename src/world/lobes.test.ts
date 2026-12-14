/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decorate } from './decor.ts';
import { cityOf } from './city.ts';
import { festiveLayout, KIND, STRIDE } from './festivelayout.ts';
import { islandsInCell } from './gen.ts';
import { buoyAt, onLand, siblingsOf } from './lobes.ts';
import { SHORE } from './shore.ts';

const FAR = { x: -1e9, z: -1e9 };
const cells = (f: (cx: number, cz: number, l: ReturnType<typeof islandsInCell>, seed: number) => void): void => {
  for (const seed of [1, 5, 123])
    for (let cz = -12; cz < 12; cz++)
      for (let cx = -12; cx < 12; cx++) f(cx, cz, islandsInCell(cx, cz, seed, FAR), seed);
};

test('decor rocks never sit on a sister lobe', () => {
  let rocks = 0;
  cells((_, __, l, seed) => {
    for (const i of l)
      for (const r of decorate(i, seed).rocks) {
        rocks++;
        assert.ok(!onLand(siblingsOf(i, seed), r.x, r.z), `rock on ${i.id}`);
      }
  });
  assert.ok(rocks > 100);
});

test('dim buoys are clear of sister lobes and outside their own waterline', () => {
  let n = 0;
  cells((_, __, l, seed) => {
    for (const d of l) {
      const b = buoyAt(d, seed);
      if (!b) continue;
      n++;
      assert.ok(!onLand(siblingsOf(d, seed), b.x, b.z));
      assert.ok(Math.hypot(b.x - d.x, b.z - d.z) >= d.r * SHORE);
    }
  });
  assert.ok(n > 100);
});

test('festival water lanterns stay off city sister islets', () => {
  let water = 0,
    cities = 0;
  cells((_, __, l, seed) => {
    const c = l[0];
    if (!c?.city || l.length < 2) return;
    const dec = decorate(c, seed),
      city = cityOf(c, seed, dec);
    if (!city) return;
    cities++;
    const sibs = siblingsOf(c, seed),
      lay = festiveLayout(c, seed, city, dec);
    for (let k = 0; k < lay.n; k++) {
      const o = k * STRIDE;
      if (lay.data[o + 7] !== KIND.water) continue;
      water++;
      assert.ok(!onLand(sibs, c.x + lay.data[o]!, c.z + lay.data[o + 2]!), `lantern on a sister of ${c.id}`);
    }
  });
  assert.ok(cities > 5 && water > 100);
});
