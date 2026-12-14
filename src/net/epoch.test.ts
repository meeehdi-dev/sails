import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearWipedState, epochAction, hasOldState } from './epoch.ts';
import { parseEpoch } from '../shared/protocol.ts';

test('epoch decision', () => {
  assert.equal(epochAction(null, 'ab12'), 'store'); // fresh browser: remember, no reset
  assert.equal(epochAction(null, 'ab12', true), 'reset'); // pre-epoch player with a save: reset once
  assert.equal(epochAction(null, null, true), 'none');
  assert.equal(epochAction('ab12', 'ab12'), 'none');
  assert.equal(epochAction('ab12', 'cd34'), 'reset');
  assert.equal(epochAction('ab12', null), 'none'); // old server / no epoch
  assert.equal(epochAction(null, null), 'none');
});

test('parseEpoch sanitizes', () => {
  assert.equal(parseEpoch({ now: 1, epoch: 'ab12' }), 'ab12');
  for (const bad of [{ now: 1 }, { epoch: 5 }, { epoch: '' }, { epoch: 'XYZ' }, { epoch: 'a'.repeat(65) }, null])
    assert.equal(parseEpoch(bad), null);
});

test('clearWipedState drops world and stones, keeps settings', () => {
  const d: Record<string, string> = {
    'sails:v1': JSON.stringify({ version: 1, settings: { a: 1 }, world: { x: 1 }, savedAt: 3 }),
    'sails:cairns': '[]',
    'sails:cairncache': '[]',
    'sails:outbox': '[]',
    'sails:plant': 'keep',
  };
  const s = {
    getItem: (k: string) => d[k] ?? null,
    setItem: (k: string, v: string) => void (d[k] = v),
    removeItem: (k: string) => {
      delete d[k];
    },
  } as unknown as Storage;
  clearWipedState(s);
  assert.deepEqual(JSON.parse(d['sails:v1']!), { version: 1, settings: { a: 1 }, world: null, savedAt: 3 });
  assert.deepEqual(Object.keys(d).sort(), ['sails:plant', 'sails:v1']);
});

test('hasOldState: a saved world or cairn keys', () => {
  const mk = (d: Record<string, string>): Storage => ({ getItem: (k: string) => d[k] ?? null }) as unknown as Storage;
  assert.equal(hasOldState(mk({})), false);
  assert.equal(hasOldState(mk({ 'sails:v1': JSON.stringify({ version: 1, world: null }) })), false);
  assert.equal(hasOldState(mk({ 'sails:v1': JSON.stringify({ version: 1, world: { x: 1 } }) })), true);
  assert.equal(hasOldState(mk({ 'sails:cairns': '[]' })), true);
  assert.equal(hasOldState(mk({ 'sails:cairncache': '[]' })), true);
  assert.equal(hasOldState(mk({ 'sails:v1': '{bad' })), false);
});
