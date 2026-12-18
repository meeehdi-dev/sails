/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import type { VisitRow } from '../shared/discoveries.ts';
import { createPoems } from './poems.ts';
import { poemOf } from './poem.ts';
import { finaleOf } from './verse.ts';

const seed = 7;
const ids: string[] = [];
for (let cz = -12; cz < 12 && ids.length < 2; cz++)
  for (let cx = -12; cx < 12 && ids.length < 2; cx++)
    for (const i of islandsInCell(cx, cz, seed))
      if (i.city && poemOf(i.id, seed, null) && ids.length < 2) ids.push(i.id);
const row = (key: string, at = 1): VisitRow => ({ kind: 'poem', key, at, hour: 0, moon: 0 });

test('sync rebuilds progress from server and pending rows; shelf is in found order', () => {
  const [a, b] = ids as [string, string];
  const n = poemOf(a, seed, null)!.steps.length;
  assert.equal(poemOf(b, seed, null)!.steps.length > 0, true);
  const poems = createPoems({ seed: () => seed, enabled: () => true, record: () => {}, announce: () => {} });
  poems.sync([
    row(`${a}:h`),
    ...Array.from({ length: n }, (_, i) => row(`${a}:${i}`)),
    row(`${b}:h`),
    ...Array.from({ length: n }, (_, i) => row(`${b}:${i}`)),
    row(`${b}:f`, 5),
    row(`${a}:f`, 0), // pending (at 0): found this session, so after b
  ]);
  assert.equal(poems.legs().filter((l) => l.cityId === a).length, n + 1); // found: one more leg to the finale
  assert.deepEqual(
    poems.found().map((f) => f.cityId),
    [b, a],
  );
  const fin = poemOf(a, seed, null)!.finale,
    la = poems.legs().filter((l) => l.cityId === a),
    pts = la[n]!.pts;
  assert.deepEqual([pts[pts.length - 2], pts[pts.length - 1]], [Math.fround(fin.x), Math.fround(fin.z)]);
  const last = poemOf(a, seed, null)!.steps.at(-1)!;
  assert.deepEqual([pts[0], pts[1]], [Math.fround(last.x), Math.fround(last.z)]);
  const fa = poems.found().find((p) => p.cityId === a)!;
  assert.deepEqual([fa.x, fa.z], [fin.x, fin.z]);
  assert.equal(poems.entries().length, 2);
  poems.sync([row(`${a}:x`)]); // malformed / unheard: nothing tracked
  assert.equal(poems.entries().length, 0);
});

test('every leg has pts; solved-but-unfound entry shows the finale', () => {
  const [a] = ids as [string];
  const n = poemOf(a, seed, null)!.steps.length;
  const poems = createPoems({ seed: () => seed, enabled: () => true, record: () => {}, announce: () => {} });
  poems.sync([row(`${a}:h`), ...Array.from({ length: n }, (_, i) => row(`${a}:${i}`))]);
  assert.ok(poems.legs().length === n && poems.legs().every((l) => l.pts.length >= 26));
  const e = poems.entries()[0]!;
  assert.equal(e.current, finaleOf(poemOf(a, seed, null)!));
});

test('a heard poem has a search zone at once, until all steps are solved', () => {
  const [a] = ids as [string];
  const f = poemOf(a, seed, null)!;
  const poems = createPoems({ seed: () => seed, enabled: () => true, record: () => {}, announce: () => {} });
  poems.listen(a);
  assert.equal(poems.areas().length, 1);
  assert.equal(poems.areas()[0]!.cityId, a);
  assert.equal(poems.areas()[0]!.theme, f.city.theme);
  assert.equal(poems.areas()[0]!.inner.length, 96);
  poems.sync([row(`${a}:h`), ...f.steps.map((_, i) => row(`${a}:${i}`))]); // all steps solved: no zone left
  assert.equal(poems.areas().length, 0);
});
