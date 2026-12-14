/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANDMARK_R, MAX_BUILDINGS, cityName, cityOf } from './city.ts';
import { THEMES, THEME_IDS } from './themes.ts';
import { decorate, inDock } from './decor.ts';
import { islandsInCell, type IslandData } from './gen.ts';
import { SHORE } from './shore.ts';
import { lighthouseOf } from './lighthouse.ts';

const cities = (seed: number, n: number): IslandData[] => {
  const out: IslandData[] = [];
  for (let cz = 0; cz < n; cz++)
    for (let cx = 0; cx < n; cx++) out.push(...islandsInCell(cx, cz, seed).filter((i) => i.city));
  return out;
};

test('12 themes with complete data', () => {
  assert.equal(THEME_IDS.length, 12);
  for (const id of THEME_IDS) {
    const t = THEMES[id];
    assert.equal(t.id, id);
    assert.ok(t.label && t.kit.roofs.length && t.names.pre.length && t.names.suf.length && t.names.mid.length);
    assert.ok(t.palette.wall.length && t.palette.roof.length && t.palette.accent.length);
  }
});

test('non-city islands have no city; cityOf is deterministic', () => {
  const plain = islandsInCell(1, 0, 1).find((i) => !i.city)!;
  assert.equal(cityOf(plain, 1), null);
  const c = cities(1, 40)[0]!;
  assert.deepEqual(cityOf(c, 1), cityOf(c, 1));
  assert.equal(cityName(c, 1), cityOf(c, 1)!.name);
});

test('layout: on land, capped, no overlaps, clear of landmark, dock and palms', () => {
  for (const i of cities(3, 40)) {
    const c = cityOf(i, 3)!,
      d = decorate(i, 3);
    assert.ok(c.buildings.length >= 6 && c.buildings.length <= MAX_BUILDINGS, `${c.buildings.length}`);
    c.buildings.forEach((b, k) => {
      assert.ok(Math.hypot(b.x - i.x, b.z - i.z) <= 0.85 * SHORE * i.r && b.y > 0);
      assert.ok(Math.hypot(b.x - i.x, b.z - i.z) > c.landmark.radius);
      assert.ok(!inDock(d.dock, b.x, b.z));
      for (const p of d.palms) assert.ok(Math.hypot(p.x - b.x, p.z - b.z) > 2);
      for (let j = 0; j < k; j++) assert.ok(Math.hypot(b.x - c.buildings[j]!.x, b.z - c.buildings[j]!.z) > 4);
    });
  }
});

test('no building footprint reaches any landmark (all seeds / themes)', () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 12; seed++)
    for (const i of cities(seed, 30)) {
      const c = cityOf(i, seed)!;
      seen.add(c.theme);
      assert.equal(c.landmark.radius, LANDMARK_R);
      for (const b of c.buildings)
        assert.ok(Math.hypot(b.x - c.landmark.x, b.z - c.landmark.z) - Math.hypot(b.w, b.d) / 2 >= LANDMARK_R);
    }
  assert.equal(seen.size, 12);
});

test('names are non-empty, deterministic, and all 12 themes are reachable', () => {
  const themes = new Set<string>(),
    names = new Set<string>();
  for (let seed = 1; seed <= 12; seed++)
    for (const i of cities(seed, 30)) {
      const c = cityOf(i, seed)!;
      assert.ok(c.name.length >= 3);
      assert.equal(c.name, cityName(i, seed));
      themes.add(c.theme);
      names.add(c.name);
    }
  assert.equal(themes.size, 12);
  assert.ok(names.size > 50);
});

test('nearestCity finds the closest city island without allocating a result', async () => {
  const { setLiveIslands, nearestCity } = await import('./query.ts');
  const info = (x: number, city?: { id: string; name: string; theme: 'sakura' }) => ({
    x,
    z: 0,
    r: 10,
    hasTrees: false,
    treesX: x,
    treesZ: 0,
    ...(city ? { city } : {}),
  });
  setLiveIslands([
    info(0),
    info(100, { id: 'a', name: 'A', theme: 'sakura' }),
    info(500, { id: 'b', name: 'B', theme: 'sakura' }),
  ]);
  const out = { id: '', name: '', theme: 'sakura' as const, dist: 0, x: 0, z: 0, radius: 0 };
  assert.ok(nearestCity(0, 0, out));
  assert.equal(out.id, 'a');
  assert.equal(nearestCity(0, 0, out, 10), false);
  setLiveIslands([]);
});

test('buildings keep clear of the lighthouse; ids and names are unchanged by it', () => {
  for (const i of cities(4, 30)) {
    const c = cityOf(i, 4)!,
      lh = lighthouseOf(i, 4)!;
    assert.equal(c.id, i.id);
    for (const b of c.buildings) assert.ok(Math.hypot(b.x - lh.x, b.z - lh.z) - Math.hypot(b.w, b.d) / 2 >= lh.radius);
  }
});
