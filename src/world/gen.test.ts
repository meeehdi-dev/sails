/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HULL_R } from '../boat/physics.ts';
import { dockBearing, decorate } from './decor.ts';
import { FOG_K_CLEAR, fogAmount } from '../sky/weather.ts';
import { GROUND } from './shore.ts';
import {
  CELL,
  CITY_R_MAX,
  DOCK_CLEAR,
  RING_GAP,
  SAND,
  SPAWN_CLEAR,
  STREAM_R,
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

const WOB = 1.12;
const dist = (a: IslandData, b: IslandData): number => Math.hypot(a.x - b.x, a.z - b.z);
// goldens captured from the generator before the formation rework (far-away spawn so nothing is filtered)
const FAR = { x: -1e6, z: -1e6 };
const CITY_GOLD: [number, string, number, number, number][] = [
  [1, '-2,-20,0', -934, -10136.193533550948, 20.53823965531774],
  [1, '0,-20,0', 301.73299099318683, -10124.889162488282, 26.372975483885966],
  [1, '4,-20,0', 2138, -10008.33974708058, 19.700151281431317],
  [1, '5,-20,0', 2754.477047637105, -10150, 29.858015759149566],
  [1, '8,-20,0', 4436.428322736174, -10015.571168432012, 20.731090167886578],
  [1, '12,-20,0', 6404.257103951648, -10024.167891275138, 24.844830195477698],
  [1, '-10,-19,0', -5030, -9528.048748234287, 21.637975619349163],
  [1, '1,-19,0', 934, -9360.280873483047, 24.097243649186566],
  [1, '-17,-18,0', -8282, -8794, 20.129441802739166],
  [1, '1,-18,0', 774.7490088790655, -8824.487094469368, 21.72258151229471],
  [123, '-11,-20,0', -5293.482608029619, -9951.114543583244, 19.046600182482507],
  [123, '5,-20,0', 2752.84963423945, -10150, 18.45032323745545],
  [123, '7,-20,0', 3674, -9818, 21.020011651853565],
  [123, '11,-20,0', 5904.117201719433, -10010.452384784818, 18.93915518000722],
  [123, '17,-20,0', 8977.716080585495, -10129.554326213896, 24.07019845180912],
  [123, '-19,-18,0', -9432.828841252252, -9125.653126528487, 25.059514456021134],
  [123, '5,-18,0', 2694.4980009011924, -9103.425590284169, 29.475991418701597],
  [123, '8,-18,0', 4316.315325291827, -8794, 25.588073454564437],
  [123, '-12,-17,0', -5936.477877214551, -8572.431155381724, 28.25638159707887],
  [123, '-11,-17,0', -5436.253105742857, -8401.919878361747, 20.168819276732393],
];

test('city goldens: id, position and city flag never change; r only by size class or the edge cap', () => {
  let same = 0;
  for (const [seed, id, x, z, r] of CITY_GOLD) {
    const [cx, cz] = id.split(',').map(Number) as [number, number];
    const c = islandsInCell(cx, cz, seed, FAR)[0]!;
    assert.equal(c.id, id);
    assert.ok(c.city);
    assert.equal(c.x, x);
    assert.equal(c.z, z);
    const edge = Math.min(c.x - cx * CELL, (cx + 1) * CELL - c.x, c.z - cz * CELL, (cz + 1) * CELL - c.z);
    const cap = (edge - RING_GAP) / (WOB * SAND);
    const ok = [r, r * 0.8, r * 1.2, r * 1.35].map((v) => Math.min(Math.max(17, v), CITY_R_MAX, cap));
    assert.ok(c.r >= ok[1]! - 1e-9 && c.r <= ok[3]! + 1e-9, `${id}: ${c.r} vs ${r}`);
    if (Math.abs(c.r - r) < 1e-9) same++;
  }
  assert.ok(same >= 5, `${same} unchanged`);
});

test('about 35-45% of cells have an island; values are in range', () => {
  let cells = 0,
    with1 = 0;
  scan(123, 30, (cx, cz, l) => {
    cells++;
    if (l.length) with1++;
    for (const i of l) {
      assert.ok(i.id.startsWith(`${cx},${cz},`));
      assert.ok(i.h > 3);
      if (i.city) assert.ok(i.r >= 17 && i.r <= CITY_R_MAX && l[0] === i);
      else assert.ok(i.r >= 5 && i.r <= 22);
      if (!i.id.endsWith(',0')) assert.ok(i.r <= 11 && !i.city);
      // spacing invariant: the wobbled sand ring ends >= RING_GAP inside the cell
      const e = WOB * SAND * i.r + RING_GAP - 1e-9;
      assert.ok(i.x - cx * CELL >= e && (cx + 1) * CELL - i.x >= e, `x ${i.id}`);
      assert.ok(i.z - cz * CELL >= e && (cz + 1) * CELL - i.z >= e, `z ${i.id}`);
    }
  });
  const f = with1 / cells;
  assert.ok(f > 0.35 && f < 0.45, `fraction ${f}`);
});

test('islands never overlap across groups; plateaus never overlap within one', () => {
  for (const seed of [1, 42, 99999]) {
    const all = islandsNear(0, 0, 6000, seed, []);
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i]!,
          b = all[j]!;
        const d = dist(a, b);
        if (a.id.split(',').slice(0, 2).join() !== b.id.split(',').slice(0, 2).join())
          assert.ok(d >= SAND * (a.r + b.r), 'overlap across cells');
        else assert.ok(d >= 0.5 * SAND * (a.r + b.r), `plateaus ${a.id} ${b.id}`);
      }
  }
});

test('every form occurs, with odds in tolerance (plain and city cells)', () => {
  const n: Record<string, number> = {};
  let plain = 0,
    cityCells = 0;
  const seen = new Set<string>();
  for (const seed of [5, 6]) {
    scan(seed, 50, (_x, _z, l) => {
      if (!l.length) return;
      const m = l[0]!;
      const key = (m.city ? 'city:' : '') + m.form;
      n[key] = (n[key] ?? 0) + 1;
      if (m.city) cityCells++;
      else plain++;
      seen.add(key);
      for (const i of l) assert.equal(i.form, m.form);
    });
  }
  const want: Record<string, number> = {
    single: 0.45,
    cluster: 0.15,
    twin: 0.15,
    cove: 0.12,
    chain: 0.08,
    atoll: 0.05,
  };
  for (const [f, p] of Object.entries(want)) {
    const got = (n[f] ?? 0) / plain;
    assert.ok(Math.abs(got - p) < 0.04, `${f}: ${got} vs ${p}`);
  }
  // measured: formations that don't fit next to a cell edge fall back (ring -> twin -> crescent), so ring/twin/single drift from 15/20/50
  const cw: Record<string, number> = { single: 0.52, twin: 0.31, crescent: 0.13, ring: 0.095 };
  for (const [f, p] of Object.entries(cw)) {
    const got = (n['city:' + f] ?? 0) / cityCells;
    assert.ok(Math.abs(got - p) < 0.04, `city ${f}: ${got} vs ${p}`);
  }
});

test('ids stay cx,cz,k', () => {
  scan(9, 20, (cx, cz, l) => l.forEach((i, k) => assert.equal(i.id, `${cx},${cz},${k}`)));
});

test('city sisters: >= 12 m channel to the city, never within +-45 deg of the dock', () => {
  let sisters = 0;
  for (const seed of [1, 5]) {
    scan(seed, 40, (_x, _z, l) => {
      const c = l[0];
      if (!c?.city) return;
      const dockA = decorate(c, seed).dock!;
      const bearing = Math.atan2(dockA.z - c.z, dockA.x - c.x);
      assert.ok(
        Math.abs(
          Math.atan2(Math.sin(bearing - dockBearing(c.x, c.z, seed)), Math.cos(bearing - dockBearing(c.x, c.z, seed))),
        ) < 0.05,
      );
      for (const s of l.slice(1)) {
        sisters++;
        assert.equal(s.city, false);
        assert.ok(s.r >= 7 && s.r <= 11);
        assert.ok(dist(c, s) - WOB * GROUND * (c.r + s.r) >= 12 - 1e-9, `channel ${s.id}`);
        const a = Math.atan2(s.z - c.z, s.x - c.x) - bearing;
        const diff = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
        assert.ok(diff >= DOCK_CLEAR, `${s.id} at ${diff} rad of the dock`);
      }
    });
  }
  assert.ok(sisters > 20, `${sisters}`);
});

test('atoll and ring have >= 2 navigable gaps between grounding circles', () => {
  const seen = { atoll: 0, ring: 0 };
  for (const seed of [5, 6]) {
    scan(seed, 40, (_x, _z, l) => {
      const f = l[0]?.form;
      if (f !== 'atoll' && f !== 'ring') return;
      seen[f]++;
      const need = f === 'atoll' ? 2 * HULL_R + 8 : 30;
      const ring = f === 'ring' ? l.slice(1) : l;
      // lobes are in ring order: consecutive pairs (atoll: closed)
      let gaps = 0;
      for (let a = 0; a < ring.length; a++) {
        const o = ring[(a + 1) % ring.length]!;
        if (dist(ring[a]!, o) - GROUND * (ring[a]!.r + o.r) >= need - 1e-9) gaps++;
      }
      assert.ok(gaps >= 2, `${l[0]!.id} ${f}: ${gaps} gaps`);
      assert.ok(l.length <= 6 || f === 'ring');
      if (f === 'atoll') assert.ok(l.length >= 5);
    });
  }
  assert.ok(seen.atoll > 5 && seen.ring > 5, JSON.stringify(seen));
});

test('twin/cove/chain sizes: lobes r 5..11, counts in range', () => {
  const range: Record<string, [number, number]> = { twin: [2, 2], cove: [3, 5], chain: [3, 4], atoll: [5, 6] };
  scan(5, 50, (_x, _z, l) => {
    const f = l[0]?.form;
    if (!f || l[0]!.city || !range[f]) return;
    assert.ok(l.length >= range[f]![0] && l.length <= range[f]![1], `${f} ${l.length}`);
    for (const i of l) assert.ok(i.r >= 5 && i.r <= 11);
  });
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

test('about 24-33% of formations are cities (mains with r >= 14 and a 48% roll; 28-30% of formations)', () => {
  let n = 0,
    c = 0;
  scan(5, 60, (_x, _z, l) => {
    if (!l.length) return;
    n++;
    if (l[0]!.city) c++;
  });
  assert.ok(c / n > 0.24 && c / n < 0.33, `${c}/${n}`);
});

test('spawn filter drops whole groups', () => {
  for (let seed = 0; seed < 20; seed++)
    for (let cz = -2; cz < 2; cz++)
      for (let cx = -2; cx < 2; cx++) {
        const a = islandsInCell(cx, cz, seed, FAR),
          b = islandsInCell(cx, cz, seed, { x: cx * CELL + 256, z: cz * CELL + 256 });
        assert.ok(b.length === 0 || b.length === a.length);
      }
});

test('streaming radius: the nearest unloaded cell edge is >= 96% fogged in clear weather', () => {
  assert.ok(fogAmount(STREAM_R - CELL * Math.SQRT1_2, FOG_K_CLEAR) >= 0.96);
});
