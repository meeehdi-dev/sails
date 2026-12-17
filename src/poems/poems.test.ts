/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import type { VisitRow } from '../shared/discoveries.ts';
import { createPoems } from './poems.ts';
import { NUDGE_S, poemOf } from './poem.ts';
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
  assert.equal(poems.legs().filter((l) => l.cityId === a).length, n);
  assert.deepEqual(
    poems.found().map((f) => f.cityId),
    [b, a],
  );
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

test('a stirred poem shows a search circle until its step is solved', () => {
  const [a] = ids as [string];
  const f = poemOf(a, seed, null)!;
  const poems = createPoems({ seed: () => seed, enabled: () => true, record: () => {}, announce: () => {} });
  poems.sync([row(`${a}:h`)]);
  assert.equal(poems.areas().length, 1); // sync shows the circle at once
  poems.sync([]);
  poems.listen(a); // a newly heard poem waits for sailing
  assert.equal(poems.areas().length, 0);
  const far = f.steps[0]!.x + 50000;
  for (let t = 0; t <= NUDGE_S + 1; t++) poems.tick(far, f.steps[0]!.z, 5, 1, null);
  assert.equal(poems.areas().length, 1);
  assert.equal(poems.areas()[0]!.cityId, a);
  assert.equal(poems.areas()[0]!.theme, f.city.theme);
  poems.sync([row(`${a}:h`), ...f.steps.map((_, i) => row(`${a}:${i}`))]); // all steps solved: no circle left
  assert.equal(poems.areas().length, 0);
});
