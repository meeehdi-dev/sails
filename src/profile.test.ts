import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeProfileCode, encodeProfileCode, loadProfile, sanitizeProfile, saveProfile } from './profile.ts';

const mem = (): Storage => {
  const d: Record<string, string> = {};
  return {
    getItem: (k: string) => d[k] ?? null,
    setItem: (k: string, v: string) => void (d[k] = v),
  } as unknown as Storage;
};

test('empty and garbage give an unset profile', () => {
  const none = { name: null, playerId: null, token: null };
  assert.deepEqual(loadProfile(mem()), none);
  for (const g of [null, 5, 'x', [], { name: 'f.u.c.k', playerId: 3, token: '' }])
    assert.deepEqual(sanitizeProfile(g), none);
});

test('round trip normalizes the name and caps fields', () => {
  const s = mem();
  assert.equal(saveProfile({ name: '  Ada  ', playerId: 'p1', token: 't'.repeat(500) }, s), true);
  assert.deepEqual(loadProfile(s), { name: 'Ada', playerId: 'p1', token: null });
});

test('profile code round-trips, including a Unicode name', () => {
  for (const name of ['Ada', 'Zoë 水手', null]) {
    const p = { name, playerId: 'p1', token: 'tok_-/+=x' };
    const c = encodeProfileCode(p)!;
    assert.match(c, /^S1-[A-Za-z0-9_-]+$/);
    assert.deepEqual(decodeProfileCode(`  ${c}\n`), p);
  }
});

test('profile code rejects junk, a wrong prefix and a missing token', () => {
  assert.equal(encodeProfileCode({ name: 'Ada', playerId: 'p1', token: null }), null);
  assert.equal(encodeProfileCode({ name: 'Ada', playerId: null, token: 't' }), null);
  const good = encodeProfileCode({ name: 'Ada', playerId: 'p1', token: 't' })!;
  const noTok = 'S1-' + btoa(JSON.stringify({ id: 'p1', name: 'Ada' }));
  for (const bad of ['', 'S1-', 'S1-%%%', 'S1-e30', 'X2-' + good.slice(3), good.slice(3), noTok])
    assert.equal(decodeProfileCode(bad), null, bad);
});
