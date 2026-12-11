/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mulberry32 } from '../world/rng.ts';
import { CAPS, SPECIES, createScheduler, makeActive, rollPod, rollSchool, type Species, type SpawnCtx } from './spawn.ts';

const ready = Object.fromEntries(SPECIES.map((s) => [s, true])) as Record<Species, boolean>;
const ctx = (o: Partial<SpawnCtx> = {}): SpawnCtx => ({ hour: 12, quality: 'high', islandDist: 1000, active: makeActive(), animated: 0, ready, ...o });

/** Run `n` seconds at 1 s ticks with instant despawn; returns spawn counts. */
function run(n: number, seed: number, o: Partial<SpawnCtx>): Record<Species, number> {
  const s = createScheduler(mulberry32(seed));
  const c = ctx(o), out = Object.fromEntries(SPECIES.map((x) => [x, 0])) as Record<Species, number>;
  for (let i = 0; i < n; i++) { const sp = s.tick(1, c); if (sp) out[sp]++; }
  return out;
}

test('frequencies over many hours match the rarity tables', () => {
  const hours = 200, n = hours * 3600;
  const r = run(n, 1, {});
  const per = (sp: Species): number => n / 60 / r[sp]; // minutes between events
  assert.ok(per('dolphins') > 6 && per('dolphins') < 12, `dolphins ${per('dolphins')}`);
  assert.ok(per('whale') > 30 && per('whale') < 60, `whale ${per('whale')}`);
  assert.ok(per('fish') < 1.5, `fish ${per('fish')}`);
  assert.ok(r.whale < r.dolphins && r.stork < r.dolphins);
});

test('10k seeded rolls respect caps and the animated budget', () => {
  const rng = mulberry32(7);
  for (let i = 0; i < 10000; i++) {
    const q = (['low', 'medium', 'high'] as const)[i % 3]!;
    const f = rollSchool(rng, q), p = rollPod(rng, 2 + (i % 5));
    assert.ok(f >= CAPS[q].fish[0] && f <= CAPS[q].fish[1]);
    assert.ok(p >= 2 && p <= 4);
  }
  const s = createScheduler(mulberry32(3), 20);
  const c = ctx({ quality: 'low', animated: 3 });
  for (let i = 0; i < 10000; i++) {
    const sp = s.tick(1, c);
    assert.ok(sp === null || sp === 'fish' || sp === 'gulls', `spawned ${sp} with no animated budget`);
    if (sp) c.active[sp] = 0;
  }
});

test('low quality: no manta/shark; one at a time otherwise', () => {
  assert.equal(run(3600 * 100, 2, { quality: 'low' }).manta, 0);
  const s = createScheduler(mulberry32(4), 50), c = ctx();
  c.active.shark = 1;
  for (let i = 0; i < 5000; i++) assert.notEqual(s.tick(1, c), 'manta');
});

test('no gulls or stork at night', () => {
  const r = run(3600 * 100, 5, { hour: 23 });
  assert.equal(r.gulls, 0);
  assert.equal(r.stork, 0);
  assert.ok(r.fish > 0);
});

test('whales never spawn near islands, and appear in open sea', () => {
  assert.equal(run(3600 * 300, 6, { islandDist: 250 }).whale, 0);
  assert.ok(run(3600 * 300, 6, { islandDist: 400 }).whale > 0);
});

test('gulls are more frequent near islands', () => {
  const near = run(3600 * 50, 8, { islandDist: 50 }).gulls, far = run(3600 * 50, 8, {}).gulls;
  assert.ok(near > far * 2, `${near} vs ${far}`);
});
