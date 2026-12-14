import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGlobal, removeLegacyKeys, writeGlobal } from './store.ts';

const mem = (init: Record<string, string> = {}): Storage => {
  const data = { ...init };
  return {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => {
      delete data[k];
    },
    key: (i: number) => Object.keys(data)[i] ?? null,
    get length() {
      return Object.keys(data).length;
    },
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

test('oversized writes return false and never throw', () => {
  assert.equal(writeGlobal('k', 'x'.repeat(600_000), mem()), false);
  const bad = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
  } as unknown as Storage;
  assert.equal(writeGlobal('k', 1, bad), false);
  assert.deepEqual(readGlobal('k', arr, bad), []);
});

test('legacy discovery, chart and stamp keys are removed, everything else stays', () => {
  const s = mem({
    'sails:discovered': '1',
    'sails:charts': '1',
    'sails:charts2': '1',
    'sails:shared': '1',
    'sails:stamps': '1',
    'sails:profile': 'keep',
    'sails:cairns': 'keep',
  });
  removeLegacyKeys(s);
  assert.equal(s.length, 2);
  assert.equal(s.getItem('sails:profile'), 'keep');
  removeLegacyKeys(null);
  removeLegacyKeys({
    get length(): number {
      throw new Error('blocked');
    },
  } as unknown as Storage);
});
