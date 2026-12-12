import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGlobal, readSeeded, writeGlobal, writeSeeded } from './store.ts';

const mem = (init: Record<string, string> = {}): Storage => {
  const data = { ...init };
  return {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
  } as unknown as Storage;
};
const arr = (raw: unknown): number[] =>
  Array.isArray(raw) ? raw.filter((n): n is number => typeof n === 'number') : [];

test('global round trip, sanitized on read', () => {
  const s = mem();
  assert.deepEqual(readGlobal('k', arr, s), []);
  assert.equal(writeGlobal('k', [1, 2], s), true);
  assert.deepEqual(readGlobal('k', arr, s), [1, 2]);
  assert.deepEqual(readGlobal('k', arr, mem({ k: '{nope' })), []);
  assert.deepEqual(readGlobal('k', arr, mem({ k: '[1,"x"]' })), [1]);
});

test('seeded values are separate per seed; garbage containers read as empty', () => {
  const s = mem();
  writeSeeded('k', 1, [1], s);
  writeSeeded('k', 2, [2], s);
  assert.deepEqual(readSeeded('k', 1, arr, s), [1]);
  assert.deepEqual(readSeeded('k', 2, arr, s), [2]);
  assert.deepEqual(readSeeded('k', 3, arr, s), []);
  for (const bad of ['[1]', '5', 'null', '"x"']) assert.deepEqual(readSeeded('k', 1, arr, mem({ k: bad })), []);
});

test('least recently used seeds are dropped', () => {
  const s = mem();
  for (let i = 0; i < 200; i++) writeSeeded('k', i, [i], s);
  writeSeeded('k', 0, [0], s); // touch the oldest
  writeSeeded('k', 999, [9], s);
  assert.deepEqual(readSeeded('k', 0, arr, s), [0]);
  assert.deepEqual(readSeeded('k', 1, arr, s), []);
  assert.deepEqual(readSeeded('k', 999, arr, s), [9]);
});

test('oversized and failing writes return false and never throw', () => {
  const s = mem();
  assert.equal(writeGlobal('k', 'x'.repeat(600_000), s), false);
  assert.equal(writeSeeded('k', 1, 'x'.repeat(600_000), s), false);
  const bad = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('quota');
    },
  } as unknown as Storage;
  assert.equal(writeGlobal('k', 1, bad), false);
  assert.equal(writeSeeded('k', 1, 1, bad), false);
  assert.deepEqual(readSeeded('k', 1, arr, bad), []);
});

test('a corrupted ~lru list is cleaned and deduped', () => {
  const s = mem({ k: JSON.stringify({ '1': [1], '2': [2], '~lru': ['2', '2', '~lru', 7, '9', '1'] }) });
  assert.equal(writeSeeded('k', 3, [3], s), true);
  const saved = JSON.parse(s.getItem('k') as string) as Record<string, unknown>;
  assert.deepEqual(saved['~lru'], ['2', '1', '3']);
  assert.deepEqual(readSeeded('k', 2, arr, s), [2]);
  const odd = mem({ k: JSON.stringify({ '1': [1], '~lru': 'x' }) });
  assert.equal(writeSeeded('k', 2, [2], odd), true);
  assert.deepEqual((JSON.parse(odd.getItem('k') as string) as Record<string, unknown>)['~lru'], ['1', '2']);
});

test('over the size cap, the oldest seeds go first and the written seed stays', () => {
  const s = mem();
  const big = 'x'.repeat(200_000);
  for (let i = 1; i <= 4; i++) assert.equal(writeSeeded('k', i, [big], s), true);
  assert.deepEqual(
    readSeeded('k', 4, (r) => r, s),
    [big],
  );
  assert.deepEqual(
    readSeeded('k', 3, (r) => r, s),
    [big],
  );
  assert.deepEqual(readSeeded('k', 1, arr, s), []);
  assert.ok((s.getItem('k') as string).length <= 500_000);
});

test('blocked default localStorage never throws', () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('SecurityError');
    },
  });
  try {
    assert.deepEqual(readGlobal('k', arr), []);
    assert.equal(writeGlobal('k', [1]), false);
    assert.deepEqual(readSeeded('k', 1, arr), []);
    assert.equal(writeSeeded('k', 1, [1]), false);
  } finally {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
