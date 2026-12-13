/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FALLBACK_NAME, FOUNDING, loadOwn, mergeStones, newStoneId, saveOwn, sanitizeOwn, validId } from './store.ts';
import { canPlace, stoneLabel } from './stack.ts';

const mem = (): Storage => {
  const m: Record<string, string> = {};
  return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => void (m[k] = v) } as Storage;
};

test('sanitize drops garbage and duplicate ids; a bad name falls back', () => {
  const o = sanitizeOwn({
    '1,2,3': [
      { id: 'abcdefgh1', at: 1700000000000, by: 'Tomás' },
      { id: 'abcdefgh1', at: 5, by: 'Dup' },
      { id: 'short', at: 5, by: 'Bad id' },
      { id: 'abcdefgh2', at: 'x', by: 'Bad time' },
      { id: 'abcdefgh3', at: -5, by: 'Neg' },
      'nope',
      { id: 'abcdefgh4', at: 1, by: 'a<b>' },
    ],
    bad: 'x',
    ['y'.repeat(50)]: [{ id: 'abcdefgh5', at: 1, by: 'Ok' }],
  });
  assert.deepEqual(o.get('1,2,3'), [
    { id: 'abcdefgh1', at: 1700000000000, by: 'Tomás' },
    { id: 'abcdefgh4', at: 1, by: FALLBACK_NAME },
  ]);
  assert.equal(o.size, 1);
  assert.equal(sanitizeOwn(null).size, 0);
  assert.equal(sanitizeOwn([]).size, 0);
});

test('stone ids are random and pass their own validation', () => {
  const a = newStoneId();
  assert.ok(validId(a) && a !== newStoneId());
  assert.ok(!validId('has space') && !validId(5));
});

test('save then load round-trips; storage failure never throws', () => {
  const st = mem(),
    own = new Map([['a', [{ id: 'abcdefgh1', at: 5, by: 'Wren' }]]]);
  assert.ok(saveOwn(own, st));
  assert.deepEqual(loadOwn(st), own);
  assert.equal(saveOwn(own, null), false);
  assert.equal(loadOwn(null).size, 0);
});

test('merge: server order kept, acknowledged own stones matched by id (not time), unacknowledged ones last', () => {
  const m = mergeStones(
    [
      { id: 'mine0001', at: 30, by: 'Me' },
      { id: 'mine0002', at: 5, by: 'Me' }, // placed on a clock that was behind: still goes after the server's stones
      { id: 'mine0003', at: 50, by: 'Me' },
    ],
    [
      { id: 'srv00001', at: 40, by: 'Kai', mine: false },
      { id: 'mine0001', at: 31, by: 'Me', mine: true }, // the server's time differs: same stone
      { id: 'srv00003', at: 10, by: 'Ines', mine: false }, // the server's order wins over its timestamps
      { id: 'srv00001', at: 40, by: 'Kai', mine: false }, // a repeated id is one stone
    ],
  );
  assert.deepEqual(
    m.map((s) => [s.id, s.mine]),
    [
      [null, false],
      ['srv00001', false],
      ['mine0001', true],
      ['srv00003', false],
      ['mine0002', true],
      ['mine0003', true],
    ],
  );
  assert.equal(mergeStones([], []).length, 1);
  assert.equal(mergeStones([], [])[0], FOUNDING);
});

test('no two in a row by the same player', () => {
  assert.ok(canPlace([FOUNDING]));
  assert.ok(!canPlace([FOUNDING, { id: 'mine0001', by: 'Me', at: 1, mine: true }]));
  assert.ok(
    canPlace([
      FOUNDING,
      { id: 'mine0001', by: 'Me', at: 1, mine: true },
      { id: 'srv00001', by: 'Kai', at: 2, mine: false },
    ]),
  );
  assert.ok(canPlace([]));
});

test('labels: name and date, villagers for the founding stone', () => {
  assert.equal(stoneLabel(FOUNDING), 'placed by the villagers');
  const at = new Date(2026, 11, 2, 12).getTime();
  assert.equal(stoneLabel({ id: 'srv00001', by: 'Tomás', at, mine: false }), 'Tomás · 2 Dec 2026');
});
