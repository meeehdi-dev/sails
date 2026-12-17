/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from './gen.ts';
import { SEGMENTS, coastline, groundY } from './shore.ts';

test('coastline points lie on the waterline, the centre is dry land', () => {
  let n = 0;
  for (let cz = -6; cz < 6; cz++)
    for (let cx = -6; cx < 6; cx++)
      for (const i of islandsInCell(cx, cz, 1)) {
        const c = coastline(i.x, i.z, i.r);
        assert.equal(c.length, SEGMENTS * 2);
        assert.ok(groundY(i.x, i.z, i.r, i.x, i.z) > 0);
        for (let k = 0; k < c.length; k += 2) {
          // the ring is linearly interpolated between samples and groundY inverts ringScale iteratively
          assert.ok(
            Math.abs(groundY(i.x, i.z, i.r, i.x + c[k]!, i.z + c[k + 1]!)) < 0.05,
            `island ${i.id} pt ${k / 2}`,
          );
        }
        n++;
      }
  assert.ok(n > 10);
});
