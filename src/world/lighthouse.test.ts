/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { perchSites } from '../wildlife/perch.ts';
import { cityOf } from './city.ts';
import { decorate } from './decor.ts';
import { islandsInCell, type IslandData } from './gen.ts';
import { LIGHTHOUSE_R, beaconOf, lightAt, lighthouseOf, lighthousesNear, type Beacon } from './lighthouse.ts';
import { SHORE } from './shore.ts';

const all = (seed: number, n: number, from = 0): IslandData[] => {
  const out: IslandData[] = [];
  for (let cz = from; cz < n; cz++) for (let cx = from; cx < n; cx++) out.push(...islandsInCell(cx, cz, seed));
  return out;
};

test('only cities have lighthouses; deterministic', () => {
  for (const i of all(5, 30)) {
    const lh = lighthouseOf(i, 5);
    assert.equal(lh !== null, i.city);
    assert.equal(beaconOf(i, 5) !== null, i.city);
    assert.deepEqual(beaconOf(i, 5), beaconOf(i, 5));
  }
});

test('on land, on the shore opposite the dock, clear of the dock', () => {
  let n = 0;
  for (let seed = 1; seed <= 6; seed++)
    for (const i of all(seed, 30).filter((o) => o.city)) {
      n++;
      const lh = lighthouseOf(i, seed)!,
        dock = decorate(i, seed).dock!;
      assert.ok(lh.y >= 0.6);
      const d = Math.hypot(lh.x - i.x, lh.z - i.z);
      assert.ok(d > i.r * SHORE * 0.35 && d < i.r * SHORE * 1.12, `${d}`);
      const da = Math.atan2(dock.z - i.z, dock.x - i.x),
        la = Math.atan2(lh.z - i.z, lh.x - i.x);
      const diff = Math.abs(Math.atan2(Math.sin(da - la), Math.cos(da - la)));
      assert.ok(diff > Math.PI - 0.8, `${diff}`);
      assert.ok(Math.hypot(lh.x - dock.x, lh.z - dock.z) > 40);
      assert.equal(lh.radius, LIGHTHOUSE_R);
    }
  assert.ok(n > 20);
});

test('characteristics: all kinds, periods 4-15 s, flash patterns match lightAt', () => {
  const kinds = new Set<string>(),
    colors = new Set<string>();
  for (let seed = 1; seed <= 8; seed++)
    for (const i of all(seed, 30)) {
      const b = beaconOf(i, seed);
      if (!b) continue;
      const c = b.char;
      kinds.add(c.kind);
      colors.add(c.color);
      assert.ok(c.period >= 4 && c.period <= 15, `${c.kind} ${c.period}`);
      assert.ok(c.on.length % 2 === 0 && c.on.every((v, k) => v <= c.period && (k === 0 || v >= c.on[k - 1]!)));
      let lit = 0,
        edges = 0,
        prev = lightAt(c, 0);
      for (let t = 0; t < c.period * 100; t++) {
        const on = lightAt(c, t / 100);
        if (on) lit++;
        if (on && !prev) edges++;
        prev = on;
        assert.equal(on, lightAt(c, t / 100 + c.period)); // periodic
      }
      assert.ok(lit > 0 && lit < c.period * 100);
      const groups = { Fl: 1, 'Fl(2)': 2, 'Fl(3)': 3, LFl: 1, Q: 4, Oc: 1, Iso: 1 }[c.kind];
      assert.ok(Math.abs(edges - groups) <= 1, `${c.kind} ${edges}`); // +-1: phase may split a group at t=0
    }
  assert.equal(kinds.size, 7);
  assert.equal(colors.size, 3);
});

test('lighthousesNear matches a brute-force scan and reuses the out array', () => {
  const out: Beacon[] = [];
  const got = lighthousesNear(1000, 1000, 3000, 7, out);
  assert.equal(got, out);
  const want = all(7, 14, -8)
    .map((i) => beaconOf(i, 7))
    .filter((b): b is Beacon => !!b && Math.hypot(b.x - 1000, b.z - 1000) <= 3000);
  const ids = (l: Beacon[]): string[] => l.map((b) => b.id).sort();
  assert.deepEqual(ids(out), ids(want));
  assert.ok(out.length > 0);
  lighthousesNear(1000, 1000, 10, 7, out);
  assert.ok(out.length <= 1);
});

test('lighthouse is clear of landmark, palms, cliff, dock and perches (many seeds)', () => {
  let n = 0;
  for (let seed = 1; seed <= 20; seed++)
    for (const i of all(seed, 30).filter((o) => o.city)) {
      const lh = lighthouseOf(i, seed);
      assert.ok(lh, `${i.id} seed ${seed}`);
      n++;
      const d = decorate(i, seed),
        c = cityOf(i, seed, d)!;
      assert.ok(Math.hypot(lh.x - c.landmark.x, lh.z - c.landmark.z) >= c.landmark.radius + lh.radius);
      for (const p of d.palms) assert.ok(Math.hypot(lh.x - p.x, lh.z - p.z) >= lh.radius + 1);
      if (d.cliff) assert.ok(Math.hypot(lh.x - d.cliff.x, lh.z - d.cliff.z) >= 9 * d.cliff.scale);
      for (const s of perchSites(i, seed)) assert.ok(Math.hypot(lh.x - s.x, lh.z - s.z) >= lh.radius);
    }
  assert.ok(n > 300);
});
