import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseSkyRes, SKY_TAKEN_ERROR } from '../shared/sky.ts';
import { currentK, mergeSky, sanitizeSky, slotState, type SkyLog } from '../sky/skylog.ts';
import { WORLD_SEED } from '../world/state.ts';
import { starCount } from '../sky/constellations.ts';
import { createOutbox } from './outbox.ts';
import { handleStars, postStar, requeueStars, type StarResult } from './sharedsky.ts';

const res = (found: unknown[], completed: unknown[] = [], k = 0) => ({ k, found, completed });
const star = (i: number, by: string, you = false, k = 0) => ({ k, i, by, at: 86_400_000, slot: i, you });

describe('sky merge', () => {
  it('server stars join the log under their finder; yours stay without a name', () => {
    const log: SkyLog = { finds: [{ k: 0, i: 1, at: 5 }], done: [], floor: 0 };
    const { added } = mergeSky(log, parseSkyRes(res([star(0, 'Bo'), star(1, 'Ada', true)]))!, WORLD_SEED);
    assert.deepEqual(added, [{ k: 0, i: 0, by: 'Bo' }]);
    assert.equal(log.finds.find((f) => f.i === 0)?.by, 'Bo');
    assert.equal(log.finds.find((f) => f.i === 1)?.by, undefined);
  });
  it('a local find someone else made first becomes theirs and keeps shining', () => {
    const log: SkyLog = { finds: [{ k: 0, i: 2, at: 5 }], done: [], floor: 0 };
    const { added } = mergeSky(log, parseSkyRes(res([star(2, 'Bo')]))!, WORLD_SEED);
    assert.equal(added.length, 0);
    assert.deepEqual(
      log.finds.map((f) => [f.i, f.by]),
      [[2, 'Bo']],
    );
  });
  it('a local-only find (offline) survives a merge that lacks it', () => {
    const log: SkyLog = { finds: [{ k: 0, i: 4, at: 5 }], done: [], floor: 0 };
    mergeSky(log, parseSkyRes(res([]))!, WORLD_SEED, new Set([4]));
    assert.equal(log.finds.length, 1);
    assert.equal(log.finds[0]!.by, undefined);
  });
  it('completed constellations missing locally are filled in; own stars kept', () => {
    const log: SkyLog = { finds: [{ k: 0, i: 0, at: 5 }], done: [], floor: 0 };
    mergeSky(log, parseSkyRes(res([], [{ k: 0, name: 'The X', at: 86_400_000, mine: 3 }], 1))!, WORLD_SEED);
    assert.equal(log.finds.filter((f) => f.k === 0).length, starCount(0, WORLD_SEED));
    assert.equal(log.finds.find((f) => f.i === 0)?.by, undefined);
    assert.equal(log.done[0]!.mine, 3);
  });
  it('ignores stars out of bounds and survives a save round trip', () => {
    const log: SkyLog = { finds: [], done: [], floor: 0 };
    mergeSky(log, { k: 0, found: [{ k: 0, i: 63, by: 'Bo', at: 1, you: false, slot: 0 }], completed: [] }, WORLD_SEED);
    assert.equal(log.finds.length, 0);
    log.finds.push({ k: 0, i: 1, at: 1, by: 'Bo' });
    assert.deepEqual(sanitizeSky(JSON.parse(JSON.stringify({ finds: log.finds }))).finds, log.finds);
  });
  it('parses defensively', () => {
    assert.equal(parseSkyRes('x'), null);
    assert.equal(parseSkyRes({ k: -1, found: [], completed: [] }), null);
    assert.equal(parseSkyRes(res([star(1, 'Bo'), star(99, 'Bo'), { ...star(2, ''), by: '' }, null]))!.found.length, 1);
  });
});

describe('sky merge: server is the truth', () => {
  it('drops local finds the server never heard of unless still queued; raises the floor', () => {
    const log: SkyLog = {
      finds: [
        { k: 1, i: 2, at: 1 },
        { k: 1, i: 3, at: 2 },
      ],
      done: [],
      floor: 0,
    };
    mergeSky(
      log,
      parseSkyRes(res([], [{ k: 0, name: 'The X', at: 86_400_000, mine: 0 }], 1))!,
      WORLD_SEED,
      new Set([64 + 3]),
    );
    assert.deepEqual(
      log.finds.filter((f) => f.k === 1).map((f) => f.i),
      [3],
    );
    assert.equal(log.floor, 1);
  });
  it('currentK never goes back below the floor', () => {
    assert.equal(currentK({ finds: [], done: [], floor: 4 }, WORLD_SEED), 4);
  });
  it('a find in a slot already used (server slot) blocks the local hint', () => {
    const log: SkyLog = { finds: [{ k: 0, i: 0, at: 1, by: 'Bo', slot: 7 }], done: [], floor: 0 };
    assert.deepEqual(slotState(log, 0, WORLD_SEED, 7), { mask: 0, used: true });
    assert.deepEqual(slotState(log, 0, WORLD_SEED, 8), { mask: 1, used: false });
  });
  it('refused posts are dropped by the handler result', async () => {
    const outbox = createOutbox({ storage: null });
    const got: StarResult[] = [];
    handleStars(outbox, { api: async () => ({ ok: false, status: 422, error: 'x', data: {} }) } as never, (_k, _i, r) =>
      got.push(r),
    );
    postStar(outbox, 0, 1, 5);
    await outbox.drain();
    assert.deepEqual(got, ['refused']);
  });
});

describe('sky outbox', () => {
  const setup = (reply: { ok: boolean; status: number; error?: string } | null) => {
    const outbox = createOutbox({ storage: null });
    const results: StarResult[] = [];
    handleStars(outbox, { api: async () => reply && { ...reply, data: {} } } as never, (_k, _i, r) => results.push(r));
    return { outbox, results };
  };
  it('ok, taken (409), refused (422); 500 and offline retry', async () => {
    for (const [reply, want] of [
      [{ ok: true, status: 200 }, 'ok'],
      [{ ok: false, status: 409, error: SKY_TAKEN_ERROR }, 'taken'],
      [{ ok: false, status: 422, error: 'x' }, 'refused'],
    ] as const) {
      const t = setup(reply);
      postStar(t.outbox, 0, 1, 5);
      await t.outbox.drain();
      assert.deepEqual(t.results, [want]);
      assert.equal(t.outbox.entries().length, 0);
    }
    for (const reply of [{ ok: false, status: 500 }, null]) {
      const t = setup(reply);
      postStar(t.outbox, 0, 1, 5);
      await t.outbox.drain();
      assert.equal(t.outbox.entries().length, 1);
    }
  });
  it('requeues only own finds', () => {
    const outbox = createOutbox({ storage: null });
    requeueStars(
      outbox,
      {
        finds: [
          { k: 0, i: 0, at: 1 },
          { k: 0, i: 1, at: 2, by: 'Bo' },
        ],
        done: [],
        floor: 0,
      },
      WORLD_SEED,
    );
    assert.deepEqual(
      outbox.entries().map((e) => e.key),
      ['0:0'],
    );
  });
});
