import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyVisit, chartsOf, emptyShared, mergeCharted } from './sharedmap.ts';

const r = (kind: string, key: string) => ({ kind, key, at: 1, hour: 1, moon: 0 }) as never;

test('charts derive from visit rows: a visit turns its ghost solid', () => {
  const c = chartsOf([
    r('sight', '1,2,0'),
    r('sight', '1,2,0'),
    r('pass', '2,2,1'),
    r('visit', '1,2,0'),
    r('secret', '3,-4'),
    r('festival', 'a:b'),
  ]);
  assert.deepEqual(c, { ghost: [], visited: ['1,2,0'], isles: ['2,2,1'], secrets: ['3,-4'] });
  assert.equal(applyVisit(c, { kind: 'sight', key: '1,2,0' }), false); // never a ghost again
  assert.equal(applyVisit(c, { kind: 'visit', key: '1,2,0' }), false);
});

test('merge: yours wins, others are replaced, unchanged ids are not reported', () => {
  const s = emptyShared();
  assert.deepEqual(mergeCharted(s, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]), ['1,2,0']);
  assert.deepEqual(mergeCharted(s, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]), []);
  assert.deepEqual(mergeCharted(s, [{ id: '1,2,0', name: 'Me', at: 2, you: true }]), ['1,2,0']);
  assert.deepEqual(s, { firsts: { '1,2,0': 2 }, others: {} });
  mergeCharted(s, [{ id: '1,2,0', name: 'Bo', at: 3, you: false }]); // a stale reply never demotes
  assert.deepEqual(s.others, {});
});
