import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadDiscovered, markDiscovered, sanitizeEntries } from './discovered.ts';

function mem(init?: string): Storage {
  const m = new Map<string, string>(init ? [['sails:discovered', init]] : []);
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  } as unknown as Storage;
}

const legacy = (id: string) => ({ id, at: null, hour: null, moon: null });
const T = { at: 1000, hour: 18.5, moon: 0.25 };

test('legacy strings become undated entries, order kept', () => {
  assert.deepEqual(sanitizeEntries(['b', 'a']), [legacy('b'), legacy('a')]);
});

test('mixed and garbage input', () => {
  const out = sanitizeEntries([
    'a',
    { id: 'b', at: 5, hour: 25, moon: -0.25 },
    { id: 'a', at: 9, hour: 1, moon: 0 }, // duplicate id
    { id: 'c', at: 'x' },
    { id: '', at: 1 },
    { id: 'd', at: -3 },
    { id: 'e', at: 7 },
    3,
    null,
    [],
  ]);
  assert.deepEqual(out, [
    legacy('a'),
    { id: 'b', at: 5, hour: 1, moon: 0.75 },
    legacy('c'),
    legacy('d'),
    { id: 'e', at: 7, hour: null, moon: null },
  ]);
  for (const bad of [null, 5, 'x', {}, undefined]) assert.deepEqual(sanitizeEntries(bad), []);
});

test('mark records time, hour and moon; load per seed', () => {
  const s = mem();
  assert.deepEqual(loadDiscovered(1, s), []);
  assert.equal(markDiscovered(1, 'a', T, s), true);
  markDiscovered(1, 'a', { at: 2, hour: 1, moon: 0 }, s); // no overwrite
  markDiscovered(1, 'b', T, s);
  markDiscovered(2, 'z', T, s);
  assert.deepEqual(loadDiscovered(1, s), [
    { id: 'a', ...T },
    { id: 'b', ...T },
  ]);
  assert.deepEqual(loadDiscovered(2, s), [{ id: 'z', ...T }]);
});

test('legacy storage is upgraded on the next mark', () => {
  const s = mem(JSON.stringify({ '1': ['a'] }));
  assert.deepEqual(loadDiscovered(1, s), [legacy('a')]);
  markDiscovered(1, 'b', T, s);
  assert.deepEqual(loadDiscovered(1, s), [legacy('a'), { id: 'b', ...T }]);
});

test('bad JSON and failing storage never throw', () => {
  assert.deepEqual(loadDiscovered(1, mem('{nope')), []);
  const bad = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
  } as unknown as Storage;
  assert.equal(markDiscovered(1, 'a', T, bad), false);
});

test('seed cap keeps the most recent seeds', () => {
  const s = mem();
  for (let i = 0; i < 205; i++) markDiscovered(i, 'a', T, s);
  assert.equal(loadDiscovered(204, s).length, 1);
  assert.deepEqual(loadDiscovered(0, s), []);
});

test('hour and moon are rounded to 3 decimals', () => {
  const s = mem();
  markDiscovered(1, 'a', { at: 1, hour: 23.99999, moon: 0.123456 }, s);
  assert.deepEqual(loadDiscovered(1, s), [{ id: 'a', at: 1, hour: 0, moon: 0.123 }]);
});
