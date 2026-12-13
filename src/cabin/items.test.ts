import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Object3D } from 'three';
import { createCabinItems, type CabinItem } from './items.ts';

const item = (id: string, over: Partial<CabinItem> = {}): CabinItem => ({
  id,
  label: id,
  icon: 'book',
  mesh: new Object3D(),
  open() {},
  ...over,
});

test('registry keeps order, replaces by id and notifies', () => {
  const r = createCabinItems();
  let n = 0;
  r.onChange(() => n++);
  r.add(item('a'));
  r.add(item('b'));
  r.add(item('a', { label: 'A2' }));
  assert.deepEqual(
    r.list().map((i) => i.label),
    ['A2', 'b'],
  );
  assert.equal(n, 3);
});

test('open runs the handler, but not for placeholders or unknown ids', () => {
  const r = createCabinItems();
  const hits: string[] = [];
  r.add(item('a', { open: () => hits.push('a') }));
  r.add(item('s', { soon: true, open: () => hits.push('s') }));
  r.open('a');
  r.open('s');
  r.open('nope');
  assert.deepEqual(hits, ['a']);
});

test('hover tracks known ids only and fires once per change', () => {
  const r = createCabinItems();
  r.add(item('a'));
  const seen: (string | null)[] = [];
  r.onHover((id) => seen.push(id));
  r.hover('a');
  r.hover('a');
  assert.equal(r.hovered, 'a');
  r.hover('ghost');
  assert.equal(r.hovered, null);
  assert.deepEqual(seen, ['a', null]);
});

test('relabel changes the label once and notifies only on a change', () => {
  const r = createCabinItems();
  r.add(item('a'));
  let n = 0;
  r.onChange(() => n++);
  r.relabel('a', 'Hello');
  r.relabel('a', 'Hello');
  r.relabel('nope', 'x');
  assert.equal(r.get('a')?.label, 'Hello');
  assert.equal(n, 1);
});
