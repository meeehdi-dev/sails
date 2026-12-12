/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CELL,
  CITY_MARGIN,
  EDGE_MARGIN,
  SAND,
  SPAWN_CLEAR,
  islandsInCell,
  islandsNear,
  type IslandData,
} from './gen.ts';

const SPAWN = { x: 0, z: 0 };
const scan = (seed: number, n: number, f: (cx: number, cz: number, l: IslandData[]) => void): void => {
  for (let cz = -n; cz < n; cz++) for (let cx = -n; cx < n; cx++) f(cx, cz, islandsInCell(cx, cz, seed, SPAWN));
};

test('same seed gives the same islands, different seeds differ', () => {
  const a: IslandData[][] = [],
    b: IslandData[][] = [],
    c: IslandData[][] = [];
  scan(42, 10, (_x, _z, l) => a.push(l));
  scan(42, 10, (_x, _z, l) => b.push(l));
  scan(7, 10, (_x, _z, l) => c.push(l));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test('about 35-45% of cells have an island; values are in range', () => {
  let cells = 0,
    with1 = 0;
  scan(123, 30, (cx, cz, l) => {
    cells++;
    if (l.length) with1++;
    for (const i of l) {
      const m = i.city ? CITY_MARGIN : EDGE_MARGIN;
      if (i.city) assert.ok(i.r >= 21 && i.r <= 33 && l[0] === i);
      else assert.ok(i.r >= 5 && i.r <= 22 && i.h > 3);
      assert.ok(i.id.startsWith(`${cx},${cz},`));
      assert.ok(i.x >= cx * CELL + m && i.x <= (cx + 1) * CELL - m);
      assert.ok(i.z >= cz * CELL + m && i.z <= (cz + 1) * CELL - m);
    }
  });
  const f = with1 / cells;
  assert.ok(f > 0.33 && f < 0.45, `fraction ${f}`);
});

test('islands never overlap (sand rings), within a cell or across cells', () => {
  let clusters = 0;
  for (const seed of [1, 42, 99999]) {
    const all = islandsNear(0, 0, 6000, seed, []);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!,
          b = all[j]!;
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= SAND * (a.r + b.r), 'overlap');
      }
    scan(seed, 20, (_x, _z, l) => {
      if (l.length > 1) clusters++;
    });
  }
  assert.ok(clusters > 0, 'expected some clusters');
});

test('spawn clear zone is respected, for any spawn point', () => {
  for (const spawn of [
    { x: 0, z: 0 },
    { x: 300, z: 280 },
    { x: -1e6 + 10, z: 5e5 + 200 },
  ]) {
    for (let seed = 0; seed < 30; seed++) {
      const cx = Math.floor(spawn.x / CELL),
        cz = Math.floor(spawn.z / CELL);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          for (const i of islandsInCell(cx + dx, cz + dz, seed, spawn)) {
            assert.ok(Math.hypot(i.x - spawn.x, i.z - spawn.z) - SAND * i.r >= SPAWN_CLEAR);
          }
        }
    }
  }
});

test('islandsNear finds exactly the islands in range', () => {
  const out: IslandData[] = [];
  islandsNear(1234, -777, 500, 5, out);
  const all = islandsNear(1234, -777, 5000, 5, []);
  const want = all.filter((i) => Math.hypot(i.x - 1234, i.z + 777) <= 500 + SAND * i.r);
  assert.equal(out.length, want.length);
  assert.ok(out.length > 0);
});

test('about 20-25% of islands are cities', () => {
  let n = 0,
    c = 0;
  scan(5, 60, (_x, _z, l) => {
    for (const i of l) {
      n++;
      if (i.city) c++;
    }
  });
  assert.ok(c / n > 0.18 && c / n < 0.27, `${c}/${n}`);
});

test('islands of non-city cells are bit-identical to the pre-city generator (satellites of city cells are re-placed)', () => {
  const far = { x: -1e6, z: -1e6 };
  const a = islandsInCell(4, 0, 1, far).map((i) => [i.x, i.z, i.r, i.h]);
  assert.deepEqual(a, [
    [2392.4939476959407, 425.98101782239974, 21, 14],
    [2348.8362503913304, 344.590392540546, 8, 6],
    [2292.7042575020046, 428.28878102337563, 8, 6],
  ]);
  const l = islandsInCell(1, 0, 1, far);
  assert.deepEqual(
    l.map((i) => [i.x, i.z, i.r, i.h]),
    [
      [796.9035437628627, 408.3067197352648, 12, 9],
      [767.2100205835956, 304.28615251250056, 8, 6],
    ],
  );
  assert.deepEqual(
    l.map((i) => i.id),
    ['1,0,0', '1,0,1'],
  );
});
