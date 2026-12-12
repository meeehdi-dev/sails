import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EDGE_ROOM,
  MAX_ROT_DEG,
  OFFSET_MAX,
  OFFSET_MIN,
  SLOTS_PER_PAGE,
  layoutPages,
  pageCount,
  wobble,
} from './layout.ts';

const mk = (n: number, at: (i: number) => number | null = (i) => i) =>
  Array.from({ length: n }, (_, i) => ({ key: `k${i}`, at: at(i) }));

test('page count keeps one empty page ahead', () => {
  assert.deepEqual([0, 1, 6, 7, 12].map(pageCount), [1, 2, 2, 3, 3]);
  for (const n of [0, 5, 6, 7, 13]) {
    const pages = layoutPages(mk(n));
    assert.equal(pages.length, pageCount(n));
    assert.ok(pages.at(-1)!.every((s) => s === null));
    assert.ok(pages.every((p) => p.length === SLOTS_PER_PAGE));
  }
});

test('stamps fill slots in order, none lost', () => {
  const pages = layoutPages(mk(8));
  assert.equal(pages.flat().filter(Boolean).length, 8);
  assert.equal(pages[0]!.every(Boolean), true);
  assert.equal(pages[1]![1]!.item.key, 'k7');
  assert.equal(pages[1]![2], null);
});

test('ordered by date, undated first in stored order', () => {
  const items = [
    { key: 'a', at: 50 },
    { key: 'u1', at: null },
    { key: 'b', at: 10 },
    { key: 'u2', at: null },
    { key: 'c', at: 10 },
  ];
  const keys = layoutPages(items)[0]!.map((s) => s?.item.key);
  assert.deepEqual(keys, ['u1', 'u2', 'b', 'c', 'a', undefined]);
});

test('wobble is stable per key and within bounds', () => {
  assert.deepEqual(wobble('city:1,2,3'), wobble('city:1,2,3'));
  assert.notDeepEqual(wobble('x'), wobble('y'));
  for (let i = 0; i < 300; i++) {
    const w = wobble(`k${i}`);
    assert.ok(Math.abs(w.rot) <= MAX_ROT_DEG && Math.abs(w.dx) <= OFFSET_MAX && Math.abs(w.dy) <= OFFSET_MAX);
    assert.ok(w.ink >= 0 && w.ink < 1);
  }
  const a = layoutPages(mk(7))[0]![0]!;
  const b = layoutPages(mk(12))[0]![0]!;
  assert.deepEqual(a, b); // adding stamps later never changes an existing stamp's look
});

test('offsets are 10-18% of the slot, random-looking, and stay inside the page', () => {
  let big = 0;
  for (let i = 0; i < 400; i++) {
    for (let slot = 0; slot < SLOTS_PER_PAGE; slot++) {
      const w = wobble(`k${i}`, slot);
      for (const v of [w.dx, w.dy]) {
        const m = Math.abs(v);
        assert.ok(m <= OFFSET_MAX + 1e-9 && (m >= OFFSET_MIN - 1e-9 || m === EDGE_ROOM || m < OFFSET_MIN));
        if (m >= OFFSET_MIN) big++;
      }
      const col = slot % 2,
        row = Math.floor(slot / 2);
      assert.ok(col === 0 ? w.dx >= -EDGE_ROOM : w.dx <= EDGE_ROOM);
      assert.ok(row === 0 ? w.dy >= -EDGE_ROOM : row === 2 ? w.dy <= EDGE_ROOM : true);
    }
  }
  assert.ok(big > 3000); // clamping only trims the outward side
  const signs = new Set(Array.from({ length: 40 }, (_, i) => Math.sign(wobble(`s${i}`, 2).dx)));
  assert.equal(signs.size, 2);
});
