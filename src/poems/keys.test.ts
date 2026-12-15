import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VisitRow } from '../shared/discoveries.ts';
import { poemKey, poemPrereq, parsePoemKey, progressOf } from './keys.ts';

const row = (key: string): VisitRow => ({ kind: 'poem', key, at: 1, hour: 1, moon: 0 });
const C = '-3,4,0';

test('keys round-trip and reject junk', () => {
  for (const p of ['h', 'f', 0, 7] as const) assert.deepEqual(parsePoemKey(poemKey(C, p)), { cityId: C, part: p });
  for (const bad of ['', ':h', C, `${C}:x`, `${C}:01`, `${C}:-1`, `${C}:1000`, `a:${C}:h`, `${C}:`])
    assert.equal(parsePoemKey(bad), null, bad);
});

test('prereq chain: heard → 0 → … → last → found', () => {
  const pre = (k: string) => poemPrereq(parsePoemKey(k)!, 4);
  assert.equal(pre(`${C}:h`), null);
  assert.equal(pre(`${C}:0`), `${C}:h`);
  assert.equal(pre(`${C}:2`), `${C}:1`);
  assert.equal(pre(`${C}:f`), `${C}:3`);
});

test('progress: contiguous solved run only, per city, poem rows only', () => {
  const rows = [row(`${C}:h`), row(`${C}:0`), row(`${C}:1`), row(`${C}:3`), row('9,9,0:0'), row(`${C}:f`)];
  assert.deepEqual(progressOf(rows, C), { heard: true, solved: 2, found: true });
  assert.deepEqual(progressOf(rows, '9,9,0'), { heard: false, solved: 1, found: false });
  assert.deepEqual(progressOf([{ ...row(`${C}:0`), kind: 'visit' }], C), { heard: false, solved: 0, found: false });
});
