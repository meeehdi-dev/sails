import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellsAround, fetchCharts, fetchRecentCharts, fetchVisits, postVisit, visitRetryMs } from './shared.ts';

const reply = (r: unknown) => ({ api: async () => r }) as never;
const ok = (data: unknown) => reply({ ok: true, status: 200, data });
const row = { kind: 'visit', key: '1,2,0', at: 5, hour: 13.5, moon: 0.25 };

test('postVisit: parsed, or null offline / refused / unreadable', async () => {
  const res = await postVisit(
    ok({ isNew: true, stamp: row, first: { name: 'Ada', at: 5 }, you: false }),
    'visit',
    '1,2,0',
  );
  assert.deepEqual(res, { isNew: true, stamp: row, first: { name: 'Ada', at: 5 }, you: false });
  assert.equal(
    (await postVisit(ok({ isNew: true, stamp: row, first: null, you: false }), 'sight', '1,2,0'))?.first,
    null,
  );
  assert.equal(await postVisit(reply(null), 'visit', '1,2,0'), null); // offline: nothing is queued
  assert.equal(await postVisit(reply({ ok: false, status: 422, error: '' }), 'visit', '1,2,0'), null);
  assert.equal(await postVisit(ok({ nonsense: 1 }), 'visit', '1,2,0'), null);
  assert.equal(
    await postVisit(ok({ isNew: true, stamp: { ...row, hour: 99 }, first: null, you: false }), 'visit', '1,2,0'),
    null,
  );
});

test('fetchVisits drops junk rows and is null offline', async () => {
  assert.equal(await fetchVisits(reply(null)), null);
  const l = await fetchVisits(
    ok({ visits: [row, { ...row, kind: 'bottle' }, { ...row, key: '' }, 7, { ...row, moon: 2 }] }),
  );
  assert.deepEqual(l, [row]);
});

test('charts fetch and cell window', async () => {
  assert.equal(cellsAround(600, -10, 3).length, 49);
  assert.deepEqual(cellsAround(600, -10, 0), [[1, -1]]);
  assert.equal(await fetchCharts(reply(null), [[0, 0]]), null);
  assert.equal(await fetchRecentCharts(reply(null)), null);
  const l = await fetchCharts(ok({ islands: [{ id: '0,0,0', name: 'Bo', at: 2, you: false }] }), [[0, 0]]);
  assert.equal(l?.[0]?.name, 'Bo');
});

test('a refused visit post (403: no fresh position yet) keeps retrying for minutes, not seconds', () => {
  const waits: number[] = [];
  for (let i = 0; visitRetryMs(i) !== null; i++) waits.push(visitRetryMs(i)!);
  assert.equal(visitRetryMs(0), 4000);
  assert.ok(waits.reduce((a, b) => a + b, 0) >= 120_000 && waits.every((w) => w <= 30_000));
});
