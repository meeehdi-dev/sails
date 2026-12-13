import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOutbox } from './outbox.ts';
import { cellsAround, claimIsland, fetchCharts, handleClaims } from './shared.ts';

const reply = (r: unknown) => ({ api: async () => r }) as never;

test('claims: delivered, retried, dropped', async () => {
  const seen: string[] = [];
  const run = async (r: unknown) => {
    const ob = createOutbox({ storage: null });
    handleClaims(ob, reply(r), (id, res) => seen.push(`${id}:${res.first.name}:${res.you}`));
    claimIsland(ob, '1,2,0');
    await ob.drain();
    return ob.entries().length;
  };
  assert.equal(await run({ ok: true, status: 200, data: { first: { name: 'Ada', at: 1 }, you: false } }), 0);
  assert.deepEqual(seen, ['1,2,0:Ada:false']);
  assert.equal(await run(null), 1); // offline
  assert.equal(await run({ ok: false, status: 429, error: '', retryAfterMs: 1 }), 1);
  assert.equal(await run({ ok: false, status: 404, error: '', retryAfterMs: null }), 1); // old server
  assert.equal(await run({ ok: false, status: 422, error: '', retryAfterMs: null }), 0);
  assert.equal(await run({ ok: true, status: 200, data: { nonsense: 1 } }), 0); // unreadable: delivered, no result
});

test('charts fetch and cell window', async () => {
  assert.equal(cellsAround(600, -10, 3).length, 49);
  assert.deepEqual(cellsAround(600, -10, 0), [[1, -1]]);
  assert.equal(await fetchCharts(reply(null), [[0, 0]]), null);
  const l = await fetchCharts(
    reply({ ok: true, status: 200, data: { islands: [{ id: '0,0,0', name: 'Bo', at: 2, you: false }] } }),
    [[0, 0]],
  );
  assert.equal(l?.[0]?.name, 'Bo');
});
