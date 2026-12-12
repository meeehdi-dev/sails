/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityById } from './atlas.ts';
import { cityOf } from './city.ts';
import { islandsInCell, type IslandData } from './gen.ts';
import { SHORE } from './shore.ts';
import { THEME_IDS, themeOf } from './themes.ts';

const all = (seed: number): IslandData[] => {
  const out: IslandData[] = [];
  for (let cz = -5; cz < 5; cz++) for (let cx = -5; cx < 5; cx++) out.push(...islandsInCell(cx, cz, seed));
  return out;
};

test('cityById matches the cityOf path', () => {
  const seed = 7;
  for (const force of [null, THEME_IDS[3]!]) {
    const cs = all(seed).filter((i) => i.city);
    assert.ok(cs.length > 0);
    for (const i of cs) {
      const c = cityById(i.id, seed, force)!;
      assert.equal(c.name, cityOf(i, seed, undefined, force)!.name);
      assert.equal(c.theme, force ?? themeOf(i, seed).id);
      assert.deepEqual([c.x, c.z, c.r], [i.x, i.z, i.r * SHORE]);
    }
  }
});

test('malformed ids give null', () => {
  for (const id of ['', 'abc', '1,2', '1,2,3,4', '1,2,x', '1.5,2,0', ' 1,2,0'])
    assert.equal(cityById(id, 1, null), null);
});

test('non-city and stale ids give null', () => {
  const plain = all(7).find((i) => !i.city)!;
  assert.equal(cityById(plain.id, 7, null), null);
  assert.equal(cityById('0,0,99', 7, null), null);
});
