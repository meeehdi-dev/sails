import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadDiscovered, markDiscovered, sanitizeDiscovered } from './discovered.ts';

function mem(init?: string): Storage {
  const m = new Map<string, string>(init ? [['sails:discovered', init]] : []);
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  } as unknown as Storage;
}

test('sanitize drops junk', () => {
  assert.deepEqual(
    { ...sanitizeDiscovered({ '1': ['a', 3, '', 'a', null], '2': 'x', '3': { a: 1 } }) },
    { '1': ['a'] },
  );
  for (const bad of [null, 5, 'x', [], undefined]) assert.deepEqual({ ...sanitizeDiscovered(bad) }, {});
});

test('mark and load per seed', () => {
  const s = mem();
  assert.deepEqual(loadDiscovered(1, s), []);
  assert.equal(markDiscovered(1, 'a', s), true);
  markDiscovered(1, 'a', s);
  markDiscovered(1, 'b', s);
  markDiscovered(2, 'z', s);
  assert.deepEqual(loadDiscovered(1, s), ['a', 'b']);
  assert.deepEqual(loadDiscovered(2, s), ['z']);
});

test('bad JSON and failing storage never throw', () => {
  assert.deepEqual(loadDiscovered(1, mem('{nope')), []);
  const bad = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
  } as unknown as Storage;
  assert.equal(markDiscovered(1, 'a', bad), false);
});

test('seed cap keeps the most recent seeds', () => {
  const s = mem();
  for (let i = 0; i < 205; i++) markDiscovered(i, 'a', s);
  assert.deepEqual(loadDiscovered(204, s), ['a']);
  assert.deepEqual(loadDiscovered(0, s), []);
});
