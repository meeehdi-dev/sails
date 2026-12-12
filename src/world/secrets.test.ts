import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandById } from './charting.ts';
import { islandsNear } from './gen.ts';
import { beaconOf, lighthousesNear } from './lighthouse.ts';
import { mulberry32 } from './rng.ts';
import { SHORE } from './shore.ts';
import {
  SECRET_KINDS,
  SECRET_R,
  compass,
  distWord,
  makeHint,
  nearestSecret,
  resolveHint,
  secretById,
  secretInCell,
  secretSolids,
  secretsNear,
  type Secret,
} from './secrets.ts';

const SEEDS = [1, 42, 0x5a115ea1];
const all = (seed: number, n = 24): Secret[] => secretsNear(0, 0, n * 512, seed, []);

test('deterministic, and a spot is owned by one cell', () => {
  for (const seed of SEEDS) {
    assert.deepEqual(all(seed), all(seed));
    for (const s of all(seed, 8)) assert.deepEqual(secretById(s.id, seed), s);
  }
  assert.notDeepEqual(all(1), all(2));
  assert.equal(secretById('nope', 1), null);
});

test('all kinds occur, and spots are not rare nor common', () => {
  for (const seed of SEEDS) {
    const list = all(seed);
    for (const k of SECRET_KINDS)
      assert.ok(
        list.some((s) => s.kind === k),
        `${seed} ${k}`,
      );
    assert.ok(list.length > 40 && list.length < 48 * 48 * 0.2, String(list.length));
  }
});

test('never overlap islands, lighthouses or each other', () => {
  for (const seed of SEEDS) {
    const list = all(seed, 14);
    for (const s of list) {
      const r = SECRET_R[s.kind];
      for (const i of islandsNear(s.x, s.z, 300, seed, []))
        assert.ok(Math.hypot(i.x - s.x, i.z - s.z) > i.r * SHORE + r, `${s.id} island ${i.id}`);
      for (const b of lighthousesNear(s.x, s.z, 300, seed, [])) assert.ok(Math.hypot(b.x - s.x, b.z - s.z) > r);
      for (const o of list) if (o !== s) assert.ok(Math.hypot(o.x - s.x, o.z - s.z) > r + SECRET_R[o.kind]);
      for (const c of secretSolids(s)) {
        for (const i of islandsNear(c.x, c.z, 300, seed, []))
          assert.ok(Math.hypot(i.x - c.x, i.z - c.z) > i.r * SHORE + c.r);
      }
    }
  }
});

test('coves and arches hug a plain island, wrecks sit in open water', () => {
  for (const s of all(1, 14)) {
    const near = islandsNear(s.x, s.z, 200, 1, []).filter((i) => !i.city);
    if (s.kind === 'wreck') continue;
    assert.ok(near.length > 0, `${s.id} ${s.kind} has no island`);
  }
});

test('nearestSecret finds the closest of a kind', () => {
  for (const k of SECRET_KINDS) {
    const s = nearestSecret(0, 0, k, 1)!;
    assert.equal(s.kind, k);
    for (const o of all(1, 10).filter((o) => o.kind === k))
      assert.ok(Math.hypot(o.x, o.z) >= Math.hypot(s.x, s.z) - 1e-6);
  }
  assert.equal(secretInCell(0, 0, 1)?.id ?? '0,0', '0,0');
});

test('compass and distance words', () => {
  assert.equal(compass(0, 0, 0, -10), 'north');
  assert.equal(compass(0, 0, 10, 0), 'east');
  assert.equal(compass(0, 0, 10, 10), 'south-east');
  assert.equal(compass(0, 0, -10, 0), 'west');
  assert.equal(distWord(100), "a stone's throw");
  assert.equal(distWord(5000), "a day's sail");
});

test('every hint resolves to a real, unfound spot', () => {
  const rng = mulberry32(5);
  let made = 0;
  for (const seed of SEEDS)
    for (let n = 0; n < 150; n++) {
      const x = (rng() - 0.5) * 40000,
        z = (rng() - 0.5) * 40000;
      const h = makeHint(x, z, seed, rng);
      if (!h) continue;
      made++;
      const s = resolveHint(h.params, seed)!;
      assert.ok(s, JSON.stringify(h));
      assert.equal(s.kind, h.spotKind);
      assert.equal(s.id, h.params.spot);
      // the spot is within hint range of the boat, and not one we already know
      assert.ok(Math.hypot(s.x - x, s.z - z) <= 3000);
      assert.equal(makeHint(x, z, seed, mulberry32(1), [s.id])?.params.spot === s.id, false);
      // a doctored hint no longer resolves
      assert.equal(resolveHint({ ...h.params, dir: h.params.dir === 'north' ? 'south' : 'north' }, seed), null);
      assert.equal(resolveHint({ ...h.params, spot: 'nowhere' }, seed), null);
    }
  assert.ok(made > 100, String(made));
});

test('light hints measure from the lighthouse and name the city; bearings are right', () => {
  const rng = mulberry32(11);
  let lights = 0;
  for (const seed of SEEDS)
    for (let n = 0; n < 300; n++) {
      const h = makeHint((rng() - 0.5) * 40000, (rng() - 0.5) * 40000, seed, rng);
      if (!h) continue;
      const s = resolveHint(h.params, seed)!;
      assert.ok(s);
      if (h.refKind !== 'light') {
        assert.equal(h.params.color, undefined);
        continue;
      }
      lights++;
      const island = islandById(h.params.ref, seed)!,
        b = beaconOf(island, seed)!;
      assert.equal(h.params.color, b.char.color);
      assert.equal(h.params.dir, compass(b.x, b.z, s.x, s.z));
      assert.equal(h.params.dist, distWord(Math.hypot(s.x - b.x, s.z - b.z)));
      assert.equal(resolveHint({ ...h.params, color: b.char.color === 'red' ? 'green' : 'red' }, seed), null);
      assert.equal(resolveHint({ ...h.params, name: 'Elsewhere' }, seed), null);
    }
  assert.ok(lights > 30, String(lights));
});

test('arch solids cover both pillars and caps; cove solids cover the back rock', () => {
  const arch = secretSolids({ id: 'a', kind: 'arch', x: 0, z: 0, yaw: 0 }),
    cove = secretSolids({ id: 'c', kind: 'cove', x: 0, z: 0, yaw: 0 });
  assert.equal(arch.length, 4);
  assert.ok(arch.slice(0, 2).every((c) => c.r >= 3));
  assert.ok(cove.some((c) => c.z < -4 && c.r >= 4));
});
