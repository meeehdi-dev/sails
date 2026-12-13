import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canPlace } from '../cairns/stack.ts';
import { expandCairn, loadCache, mergeStones, saveCache } from '../cairns/store.ts';
import { parseCairnRes } from '../shared/cairns.ts';
import { createOutbox } from './outbox.ts';
import { fetchCairn, handleStones, postStone, requeueStones, type StoneResult } from './sharedcairns.ts';

const W = (id: string, by: string, you = false) => ({ id, by, at: 1, you });

describe('cairn merge with server order', () => {
  it('older stones come unnamed, then the named ones in server order; own pending stones last', () => {
    const remote = expandCairn(5, [W('srv00001', 'Kai'), W('mine0001', 'Me', true), W('srv00003', 'Ines')]);
    assert.equal(remote.length, 5);
    assert.deepEqual(
      remote.slice(0, 2).map((s) => s.by),
      ['', ''],
    );
    const m = mergeStones(
      [
        { id: 'mine0001', at: 9, by: 'Me' }, // acknowledged: matched by id, not duplicated
        { id: 'mine0002', at: 8, by: 'Me' }, // still pending
      ],
      remote,
    );
    assert.deepEqual(m.map((s) => s.id).slice(-4), ['srv00001', 'mine0001', 'srv00003', 'mine0002']);
    assert.equal(m.length, 1 + 5 + 1);
    assert.ok(!canPlace(m)); // my pending stone is last
    assert.ok(canPlace(mergeStones([], remote))); // last is Ines's
  });
  it('parses defensively', () => {
    assert.equal(parseCairnRes('junk'), null);
    assert.equal(parseCairnRes({ total: -1, stones: [] }), null);
    const r = parseCairnRes({
      total: 3,
      stones: [W('okstone01', 'Bo'), W('x', 'Bo'), { ...W('okstone02', 'Bo'), by: '' }, null],
    });
    assert.deepEqual(
      r?.stones.map((s) => s.id),
      ['okstone01'],
    );
  });
});

describe('cairn cache', () => {
  it('round-trips named stones; unnamed old ones are rebuilt from the count', () => {
    const st = new Map<string, string>();
    const storage = {
      getItem: (k: string) => st.get(k) ?? null,
      setItem: (k: string, v: string) => void st.set(k, v),
    } as Storage;
    const r = expandCairn(4, [W('srv00001', 'Kai'), W('mine0001', 'Me', true)]);
    assert.ok(saveCache(new Map([['a', r]]), storage));
    const back = loadCache(storage).get('a')!;
    assert.deepEqual(back, r);
    assert.equal(back.length, 4);
  });
});

describe('cairn outbox', () => {
  const setup = (reply: { ok: boolean; status: number; error?: string } | null) => {
    const outbox = createOutbox({ storage: null });
    const calls: string[] = [];
    const results: [string, StoneResult][] = [];
    const online = {
      api: async (_m: string, path: string) => {
        calls.push(path);
        return reply && { ...reply, data: {} };
      },
    };
    handleStones(outbox, online as never, (_c, s, ok) => results.push([s, ok]));
    return { outbox, calls, results };
  };
  it('posts and reports acceptance', async () => {
    const t = setup({ ok: true, status: 200 });
    postStone(t.outbox, '1,2,0', 'stone0001');
    postStone(t.outbox, '1,2,0', 'stone0001'); // same stone: one entry
    await t.outbox.drain();
    assert.deepEqual(t.calls, ['/v1/cairns/1%2C2%2C0/stones']);
    assert.deepEqual(t.results, [['stone0001', 'ok']]);
    assert.equal(t.outbox.entries().length, 0);
  });
  it('409 is final and reported; 500 and offline retry quietly', async () => {
    const t = setup({ ok: false, status: 409 });
    postStone(t.outbox, '1,2,0', 'stone0002');
    await t.outbox.drain();
    assert.deepEqual(t.results, [['stone0002', 'refused']]);
    assert.equal(t.outbox.entries().length, 0);
    for (const reply of [{ ok: false, status: 500 }, null]) {
      const u = setup(reply);
      postStone(u.outbox, '1,2,0', 'stone0003');
      await u.outbox.drain();
      assert.equal(u.results.length, 0);
      assert.equal(u.outbox.entries().length, 1);
    }
  });
  it('only the two-in-a-row 409 is reported as such', async () => {
    const t = setup({ ok: false, status: 409, error: 'Not twice in a row' });
    postStone(t.outbox, '1,2,0', 'stone0004');
    await t.outbox.drain();
    assert.deepEqual(t.results, [['stone0004', 'twice']]);
  });
  it('saved unacknowledged stones are queued again, once each', () => {
    const outbox = createOutbox({ storage: null });
    const own = new Map([['1,2,0', [{ id: 'stone0005', at: 1, by: 'Me' }]]]);
    postStone(outbox, '1,2,0', 'stone0005'); // still queued from before the restart
    requeueStones(outbox, own);
    requeueStones(outbox, own);
    assert.equal(outbox.entries().length, 1);
  });
  it('fetch returns null offline', async () => {
    assert.equal(await fetchCairn({ api: async () => null } as never, 'a'), null);
  });
});
