import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CELL, SAND, islandsNear } from '../world/gen.ts';
import { DAY_REAL_S, WORLD_EPOCH_MS } from '../world/clock.ts';
import { dockTip } from '../requests/dock.ts';
import { WORLD_SEED } from '../world/state.ts';
import { LANTERN_LIFE_S, lanternPos, nightOf, type LanternParams, type LanternPos } from './drift.ts';
import { agoText, lanternLabel } from './text.ts';
import { sanitizeLanterns } from './store.ts';

const T0 = 1e6;
const mk = (i: number): LanternParams => ({
  id: `t${i}`,
  x: ((i * 7919) % 6000) - 3000,
  z: ((i * 104729) % 6000) - 3000,
  heading: i * 1.37,
  releasedAtMs: WORLD_EPOCH_MS + T0 * 1000,
  seed: i * 31 + 7,
});
const pos = (p: LanternParams, age: number): LanternPos => lanternPos(p, T0 + age, { x: 0, z: 0, fade: 0 });

test('deterministic and starts at the release point', () => {
  const p = mk(3);
  assert.deepEqual(pos(p, 5000), pos(p, 5000));
  const a = pos(p, 0);
  assert.ok(a.fade >= 0 && Math.hypot(a.x - p.x, a.z - p.z) < 60); // pushed off an island at most
});

test('drifts seaward, levels off near 400 m', () => {
  const p = { ...mk(1), x: 5000, z: 5000, heading: 0 };
  const far = (age: number): number => Math.hypot(pos(p, age).x - p.x, pos(p, age).z - p.z);
  assert.ok(far(600) < far(3 * 3600));
  const d1 = far(2 * 86400),
    d2 = far(5 * 86400);
  assert.ok(d1 > 200 && d1 < 650, String(d1));
  assert.ok(Math.abs(d1 - d2) < 160); // wander only
});

test('smooth: no jumps between 10 s steps, first 3 h and a day later', () => {
  for (let i = 0; i < 20; i++) {
    const p = mk(i);
    for (const from of [100, 86400]) {
      let prev = pos(p, from);
      for (let age = from + 10; age < from + 3 * 3600; age += 10) {
        const q = pos(p, age);
        assert.ok(Math.hypot(q.x - prev.x, q.z - prev.z) < 3, `${p.id} @${age}`);
        prev = q;
      }
    }
  }
});

test('expires after 7 days and fades over the last hours', () => {
  const p = mk(2);
  assert.equal(pos(p, -5).fade, 0);
  assert.equal(pos(p, 1000).fade, 1);
  assert.ok(pos(p, LANTERN_LIFE_S - 3600).fade < 0.5);
  assert.equal(pos(p, LANTERN_LIFE_S + 1).fade, 0);
});

test('never inside an island, over many params and times', () => {
  const near: ReturnType<typeof islandsNear> = [];
  let checked = 0,
    aimed = 0;
  for (let i = 0; i < 400; i++) {
    // release beside an island so the drift has to get around it
    const cx = (i % 20) - 10,
      cz = Math.floor(i / 20) - 10;
    const isl = islandsNear(cx * CELL + CELL / 2, cz * CELL + CELL / 2, CELL / 2, WORLD_SEED, near)[0];
    const p = mk(i);
    if (isl) {
      aimed++;
      const a = (i * 2.399) % (Math.PI * 2);
      p.x = isl.x + Math.cos(a) * isl.r * SAND * 1.3;
      p.z = isl.z + Math.sin(a) * isl.r * SAND * 1.3;
      p.heading = Math.atan2(-Math.cos(a), -Math.sin(a)); // aimed at the island
    }
    if (!isl) continue; // random release points may start on land; only real releases (open water) matter
    for (const age of [60, 900, 4000, 20000, 90000, 400000]) {
      const q = pos(p, age);
      islandsNear(q.x, q.z, 150, WORLD_SEED, near);
      for (const o of near) assert.ok(Math.hypot(q.x - o.x, q.z - o.z) >= o.r * SAND, `${p.id} @${age} in ${o.id}`);
      checked++;
    }
  }
  assert.ok(checked > 600);
  assert.ok(aimed > 100, `only ${aimed} islands aimed at`);
});

test('from real dock tips: 7 days at 10 s steps, never a jump, never in an island', () => {
  const near: ReturnType<typeof islandsNear> = [],
    cities: ReturnType<typeof islandsNear> = [];
  for (let cz = -4; cz < 4; cz++)
    for (let cx = -4; cx < 4; cx++)
      for (const i of islandsNear(cx * CELL + CELL / 2, cz * CELL + CELL / 2, CELL / 2, WORLD_SEED, []))
        if (i.city) cities.push(i);
  assert.ok(cities.length >= 8);
  let worst = 0;
  cities.slice(0, 12).forEach((c, n) => {
    const tip = dockTip(c.id, WORLD_SEED, null)!;
    for (let k = 0; k < 4; k++) {
      const p: LanternParams = {
        id: `d${n}-${k}`,
        x: tip.x,
        z: tip.z,
        heading: Math.atan2(tip.x - c.x, tip.z - c.z) + (k - 1.5) * 0.4,
        releasedAtMs: WORLD_EPOCH_MS + T0 * 1000,
        seed: n * 97 + k * 13 + 1,
      };
      let prev = pos(p, 0);
      for (let age = 10; age < LANTERN_LIFE_S; age += 10) {
        const q = pos(p, age);
        worst = Math.max(worst, Math.hypot(q.x - prev.x, q.z - prev.z));
        prev = q;
        if (age % 3600 === 0) {
          islandsNear(q.x, q.z, 120, WORLD_SEED, near);
          for (const o of near) assert.ok(Math.hypot(q.x - o.x, q.z - o.z) >= o.r * SAND * 0.89, `${p.id} @${age}`);
        }
      }
    }
  });
  assert.ok(worst < 3, `worst step ${worst}`);
});

test('nightOf: 18:00 to 06:00 share one id', () => {
  const at = (h: number, d = 10): number => (d + h / 24) * DAY_REAL_S;
  assert.equal(nightOf(at(19)), nightOf(at(23)));
  assert.equal(nightOf(at(23)), nightOf(at(2, 11)));
  assert.notEqual(nightOf(at(19)), nightOf(at(19, 11)));
});

test('label text', () => {
  assert.equal(lanternLabel(null, 5 * 3600 + 20), 'Lantern released by you, 5 hours ago');
  assert.equal(lanternLabel('Marlo', 90), 'Lantern released by Marlo, a minute ago');
  assert.equal(agoText(10), 'just now');
  assert.equal(agoText(3 * 86400), '3 days ago');
});

test('store: drops junk and expired, keeps valid', () => {
  const now = Date.now();
  const ok = { id: 'a', x: 1, z: 2, heading: 0, releasedAtMs: now - 1000, seed: 5 };
  const s = sanitizeLanterns(
    { night: 4.9, lanterns: [ok, { ...ok, id: 'old', releasedAtMs: now - 8 * 86400e3 }, { id: 3 }, null] },
    now,
  );
  assert.equal(s.lanterns.length, 1);
  assert.equal(s.night, 4);
  assert.deepEqual(sanitizeLanterns('x'), { lanterns: [], night: -1 });
});
