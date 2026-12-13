import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChartsRes, parseDiscoveryRes } from './shared/discoveries.ts';
import { loadShared, mergeCharted, saveShared, sanitizeShared, emptyShared } from './sharedcharts.ts';

const mem = (): Storage => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  } as unknown as Storage;
};

test('parsers drop junk', () => {
  assert.deepEqual(parseDiscoveryRes({ first: { name: 'Ada', at: 5 }, you: true }), {
    first: { name: 'Ada', at: 5 },
    you: true,
  });
  for (const bad of [
    null,
    {},
    { first: { name: 'Ada', at: -1 }, you: true },
    { first: { name: 'Ada', at: 1 } },
    { first: { name: '', at: 1 }, you: false },
  ])
    assert.equal(parseDiscoveryRes(bad), null);
  const l = parseChartsRes({
    islands: [
      { id: '1,2,0', name: 'Bo', at: 3, you: false },
      { id: 'x', name: 'Bo', at: 3, you: false },
      7,
      { id: '1,2,1', name: 'Bo', at: 'z', you: true },
    ],
  });
  assert.deepEqual(l, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]);
  assert.deepEqual(parseChartsRes('nope'), []);
});

test('merge: yours wins, others are replaced, persisted and sanitized', () => {
  const s = emptyShared();
  assert.equal(mergeCharted(s, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]), true);
  assert.equal(mergeCharted(s, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]), false);
  assert.equal(mergeCharted(s, [{ id: '1,2,0', name: 'Me', at: 2, you: true }]), true);
  assert.deepEqual(s, { firsts: { '1,2,0': 2 }, others: {} });
  mergeCharted(s, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]); // a stale reply never demotes
  assert.deepEqual(s.others, {});
  const st = mem();
  saveShared(5, s, st);
  assert.deepEqual(loadShared(5, st), s);
  assert.deepEqual(sanitizeShared({ firsts: { bad: 1, '3,4,0': 'x' }, others: 4 }), emptyShared());
});
