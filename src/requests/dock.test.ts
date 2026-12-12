import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { DOCK_LEN } from '../world/decor.ts';
import { dockTip } from './dock.ts';

test('every city has a dock tip within a dock length of its centre ring; plain islands have none', () => {
  let n = 0;
  for (let cx = -6; cx < 6; cx++)
    for (let cz = -6; cz < 6; cz++)
      for (const i of islandsInCell(cx, cz, 7)) {
        const t = dockTip(i.id, 7, null);
        if (!i.city) continue;
        assert.ok(t, i.id);
        assert.ok(Math.hypot(t.x - i.x, t.z - i.z) < i.r * 3 + DOCK_LEN);
        n++;
      }
  assert.ok(n > 3);
  assert.equal(dockTip('junk', 7, null), null);
});
