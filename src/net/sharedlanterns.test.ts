import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Lantern } from '../lanterns/store.ts';
import { parseLanternsRes } from '../shared/lanterns.ts';
import { handleLanterns, mergeLanterns, postLantern } from './sharedlanterns.ts';
import { createOutbox } from './outbox.ts';

const L = (id: string, by: string | null = null): Lantern => ({
  id,
  x: 0,
  z: 0,
  heading: 0,
  releasedAtMs: 1,
  seed: 1,
  by,
});

describe('lantern merge', () => {
  it('own first, remote duplicates of ours dropped, capped', () => {
    const m = mergeLanterns([L('aaaaaa')], [L('aaaaaa', 'Me'), L('bbbbbb', 'Bo'), L('cccccc', 'Cy')], 2);
    assert.deepEqual(
      m.map((l) => l.id),
      ['aaaaaa', 'bbbbbb'],
    );
    assert.equal(m[0]!.by, null);
  });
  it('parses defensively', () => {
    const ok = { id: 'abcdef1', x: 1, z: 2, heading: 0, releasedAt: 5, seed: 7, by: 'Bo', you: false };
    const r = parseLanternsRes({ lanterns: [ok, { ...ok, id: 'X' }, { ...ok, by: '' }, null, { ...ok, x: 'a' }] });
    assert.equal(r.length, 1);
    assert.deepEqual(parseLanternsRes('junk'), []);
  });
});

describe('lantern outbox', () => {
  const mem = (): Storage => {
    const m = new Map<string, string>();
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
    } as Storage;
  };
  const run = async (res: unknown) => {
    const ob = createOutbox({ storage: mem() });
    const acks: unknown[] = [];
    handleLanterns(ob, { api: async () => res as never }, (...a) => acks.push(a));
    postLantern(ob, L('abcdef1'), 'c1');
    await ob.drain();
    return { left: ob.entries().length, acks };
  };
  it('acks with the server time and seed, then clears', async () => {
    const r = await run({ ok: true, status: 200, data: { releasedAt: 9, seed: 4 } });
    assert.deepEqual(r, { left: 0, acks: [['abcdef1', 9, 4]] });
  });
  it('retries while offline or server trouble, drops refusals', async () => {
    assert.equal((await run(null)).left, 1);
    assert.equal((await run({ ok: false, status: 500, error: '', retryAfterMs: null })).left, 1);
    assert.equal((await run({ ok: false, status: 409, error: '', retryAfterMs: null })).left, 0);
    assert.equal((await run({ ok: false, status: 422, error: '', retryAfterMs: null })).left, 0);
  });
});
