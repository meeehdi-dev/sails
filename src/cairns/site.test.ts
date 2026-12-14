/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOOR_LAT, moorSpot, type MoorSpot } from '../boat/moor.ts';
import { islandsInCell } from '../world/gen.ts';
import { DOCK_HALF_W, DOCK_LEN, decorate, inDock } from '../world/decor.ts';
import { dockTip } from '../world/dock.ts';
import { cairnSite, CLEAR } from './site.ts';

const cities = (seed: number, n: number) =>
  Array.from({ length: n * n }, (_, k) => islandsInCell(k % n, Math.floor(k / n), seed))
    .flat()
    .filter((i) => i.city);

test('the cairn stands on the dock planks near the shore end, off the tip and the boat berth; deterministic', () => {
  const all = cities(3, 40);
  assert.ok(all.length > 10);
  const spot: MoorSpot = { x: 0, z: 0, yaw: 0 };
  for (const i of all) {
    const s = cairnSite(i.id, 3, null)!,
      d = decorate(i, 3).dock!,
      tip = dockTip(i.id, 3, null)!;
    assert.deepEqual(s, cairnSite(i.id, 3, null));
    assert.ok(inDock(d, s.x, s.z), 'on the dock');
    // the whole pile fits on the planks
    for (let a = 0; a < 8; a++)
      assert.ok(inDock(d, s.x + Math.cos(a) * CLEAR, s.z + Math.sin(a) * CLEAR, 1e-6), 'the pile stays on the planks');
    assert.ok(Math.hypot(s.x - tip.x, s.z - tip.z) > DOCK_LEN / 2, 'in the shore half, clear of the tip');
    // clear of the mooring spot on either side of the dock
    for (const side of [1, -1]) {
      moorSpot(d, d.x + Math.cos(d.yaw) * side, d.z - Math.sin(d.yaw) * side, d.yaw, spot);
      assert.ok(Math.hypot(s.x - spot.x, s.z - spot.z) > CLEAR + 1.5, 'clear of the berth');
    }
    assert.ok(MOOR_LAT > DOCK_HALF_W);
  }
});

test('no site for a plain island or an unknown id', () => {
  const plain = islandsInCell(1, 0, 1).find((i) => !i.city)!;
  assert.equal(cairnSite(plain.id, 1, null), null);
  assert.equal(cairnSite('nope', 1, null), null);
});
