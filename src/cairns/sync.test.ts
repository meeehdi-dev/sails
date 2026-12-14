/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlace } from './stack.ts';
import { expandCairn } from './store.ts';
import { createSync } from './sync.ts';

const mem = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as Storage;
};
const W = (id: string, by = 'Kai', you = false) => ({ id, by, at: 1, you });
const ids = (s: ReturnType<ReturnType<typeof createSync>['stones']>) => s.map((x) => x.id);
const mine = { id: 'mine00001', at: 9, by: 'Me' };

test('regression: a server list that was read before our stone landed must not erase the acknowledged stone', () => {
  const sy = createSync(() => true, mem());
  sy.setRemote('c', expandCairn(2, [W('srv00001'), W('srv00002')]));
  sy.add('c', mine);
  sy.ack('c', mine.id); // the POST succeeded ...
  sy.setRemote('c', expandCairn(2, [W('srv00001'), W('srv00002')])); // ... then a GET answered from before it
  assert.deepEqual(ids(sy.stones('c')).slice(-3), ['srv00001', 'srv00002', 'mine00001']);
  assert.ok(!canPlace(sy.stones('c')), 'still your stone on top');
  // the next list that has it (in the server's order, someone else's stone landed first) settles it
  sy.setRemote('c', expandCairn(4, [W('srv00001'), W('srv00002'), W('srv00003'), W('mine00001', 'Me', true)]));
  assert.deepEqual(ids(sy.stones('c')).slice(-2), ['srv00003', 'mine00001']);
  assert.equal(sy.stones('c').length, 1 + 4, 'no duplicate');
});

test('regression: an ack before any server list must not turn the pile into founding + your stone, nor be cached as the pile', () => {
  const st = mem(),
    sy = createSync(() => true, st);
  sy.add('c', mine);
  sy.ack('c', mine.id);
  assert.deepEqual(ids(sy.stones('c')), [null, 'mine00001']);
  assert.equal(createSync(() => true, st).stones('c').length, 1, 'nothing fabricated into the saved cache');
  sy.setRemote('c', expandCairn(700, [W('srv00001'), W('mine00001', 'Me', true)])); // the real pile arrives
  assert.equal(sy.stones('c').length, 701);
});

test('alternating turns: once someone else added after you, you can add again', () => {
  const sy = createSync(() => false);
  sy.setRemote('c', expandCairn(1, [W('srv00001')]));
  assert.ok(canPlace(sy.stones('c')));
  sy.add('c', mine);
  assert.ok(!canPlace(sy.stones('c')));
  sy.ack('c', mine.id);
  assert.ok(!canPlace(sy.stones('c')));
  sy.setRemote('c', expandCairn(3, [W('srv00001'), W('mine00001', 'Me', true), W('srv00002')]));
  assert.ok(canPlace(sy.stones('c')));
});

test('reject takes the stone off, and only ours', () => {
  const sy = createSync(() => false);
  sy.add('c', mine);
  assert.ok(sy.reject('c', mine.id));
  assert.ok(!sy.reject('c', mine.id));
  assert.equal(sy.stones('c').length, 1);
});

test('a pushed stone from another player is appended to the known list once; unknown cairns wait for the fetch', () => {
  const sy = createSync(() => true, mem());
  const s = { id: 'live00001', at: 5, by: 'Ada', mine: false };
  assert.equal(sy.addRemote('c', s), false, 'no base list: the next fetch brings it');
  sy.setRemote('c', expandCairn(1, [W('srv00001')]));
  assert.equal(sy.addRemote('c', s), true);
  assert.equal(sy.addRemote('c', s), false, 'a repeat is ignored');
  assert.deepEqual(ids(sy.stones('c')), [null, 'srv00001', 'live00001']);
  sy.setRemote('c', expandCairn(2, [W('srv00001'), W('live00001', 'Ada')])); // the periodic fetch confirms, no duplicate
  assert.deepEqual(ids(sy.stones('c')), [null, 'srv00001', 'live00001']);
});
