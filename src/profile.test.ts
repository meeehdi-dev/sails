import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadProfile, sanitizeProfile, saveProfile } from './profile.ts';

const mem = (): Storage => {
  const d: Record<string, string> = {};
  return {
    getItem: (k: string) => d[k] ?? null,
    setItem: (k: string, v: string) => void (d[k] = v),
  } as unknown as Storage;
};

test('empty and garbage give an unset profile', () => {
  const none = { name: null, playerId: null, token: null, recovery: null };
  assert.deepEqual(loadProfile(mem()), none);
  for (const g of [null, 5, 'x', [], { name: 'f.u.c.k', playerId: 3, token: '' }])
    assert.deepEqual(sanitizeProfile(g), none);
});

test('round trip normalizes the name and caps fields', () => {
  const s = mem();
  assert.equal(saveProfile({ name: '  Ada  ', playerId: 'p1', token: 't'.repeat(500), recovery: 'R' }, s), true);
  assert.deepEqual(loadProfile(s), { name: 'Ada', playerId: 'p1', token: null, recovery: 'R' });
});
