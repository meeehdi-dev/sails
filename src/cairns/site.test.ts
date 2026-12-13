/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { cityOf } from '../world/city.ts';
import { LANDMARK_R, MOUND_FOOT } from '../world/city.ts';
import { decorate, inDock } from '../world/decor.ts';
import { lighthouseOf } from '../world/lighthouse.ts';
import { dockTip } from '../requests/dock.ts';
import { cairnSite, CLEAR } from './site.ts';

const cities = (seed: number, n: number) =>
  Array.from({ length: n * n }, (_, k) => islandsInCell(k % n, Math.floor(k / n), seed))
    .flat()
    .filter((i) => i.city);

test('a cairn site beside the dock root, clear of buildings, lighthouse and dock; deterministic', () => {
  let found = 0;
  const all = cities(3, 40);
  assert.ok(all.length > 10);
  for (const i of all) {
    const s = cairnSite(i.id, 3, null);
    assert.deepEqual(s, cairnSite(i.id, 3, null));
    if (!s) continue;
    found++;
    const city = cityOf(i, 3)!,
      d = decorate(i, 3),
      tip = dockTip(i.id, 3, null)!;
    assert.ok(Math.hypot(s.x - tip.x, s.z - tip.z) < 45, 'near the dock');
    assert.ok(s.y > 0.05, 'on dry sand');
    for (const b of city.buildings)
      assert.ok(Math.hypot(b.x - s.x, b.z - s.z) >= Math.hypot(b.w, b.d) / 2 + CLEAR - 1e-6);
    const lh = lighthouseOf(i, 3, d);
    if (lh) assert.ok(Math.hypot(lh.x - s.x, lh.z - s.z) > lh.radius + CLEAR);
    assert.ok(!inDock(d.dock, s.x, s.z, CLEAR), 'off the dock');
    assert.ok(
      Math.hypot(s.x - city.landmark.x, s.z - city.landmark.z) > LANDMARK_R + CLEAR - 1e-6,
      'clear of the landmark',
    );
    assert.ok(Math.hypot(s.x - i.x, s.z - i.z) > MOUND_FOOT + CLEAR - 1e-6, 'clear of the mound');
    if (d.cliff)
      assert.ok(Math.hypot(d.cliff.x - s.x, d.cliff.z - s.z) > 9 * d.cliff.scale + CLEAR - 1e-6, 'clear of the cliff');
    for (const p of d.palms) assert.ok(Math.hypot(p.x - s.x, p.z - s.z) >= CLEAR);
  }
  assert.ok(found >= all.length * 0.8, `${found}/${all.length} cities have a cairn`);
});

test('no site for a plain island or an unknown id', () => {
  const plain = islandsInCell(1, 0, 1).find((i) => !i.city)!;
  assert.equal(cairnSite(plain.id, 1, null), null);
  assert.equal(cairnSite('nope', 1, null), null);
});
