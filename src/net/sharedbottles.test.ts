import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseBottlesRes, type WireBottle } from '../shared/bottles.ts';
import { bottleText } from '../bottles/content.ts';
import { sanitizeThrows, throwsLeft } from '../bottles/throws.ts';
import { createOutbox } from './outbox.ts';
import { handleBottles, mergeRemote, nearestRemote, postBottle, postFound } from './sharedbottles.ts';

const W = (id: string, over: Partial<WireBottle> = {}): WireBottle => ({
  id,
  phrases: ['hello'],
  x: 10,
  z: 0,
  by: 'Bo',
  at: 0,
  ...over,
});
const mem = (): Storage => {
  const data: Record<string, string> = {};
  return {
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => void (data[k] = v),
  } as Storage;
};

describe('daily throws', () => {
  it('counts the daily throws like the server', () => {
    assert.equal(throwsLeft([1000, 2000, 3000], 4000), 0);
    assert.equal(throwsLeft([1000, 2000, 3000], 1000 + 86_400_001), 1);
    assert.deepEqual(sanitizeThrows(['x', 5, -1, null]), [5]);
  });
});

describe('remote bottles', () => {
  it('parses defensively: unknown phrase ids dropped, junk and repeats skipped', () => {
    const r = parseBottlesRes({
      bottles: [
        W('pabcdefgh1', { phrases: ['hello', 'nope'] }),
        W('pabcdefgh1'),
        W('X'),
        W('pabcdefgh2', { phrases: ['nope'] }),
        null,
      ],
    });
    assert.deepEqual(
      r.map((b) => [b.id, b.phrases]),
      [['pabcdefgh1', ['hello']]],
    );
    assert.deepEqual(parseBottlesRes('junk'), []);
  });
  it('merge: remote letters named "from", already found or floating ones skipped', () => {
    const pool = mergeRemote([W('pabcdefgh1'), W('pabcdefgh2'), W('pabcdefgh3')], new Set(['pabcdefgh2']));
    assert.deepEqual(
      pool.map((p) => p.bottle.id),
      ['pabcdefgh1', 'pabcdefgh3'],
    );
    assert.equal(pool[0]!.bottle.source, 'remote');
    assert.equal(bottleText(pool[0]!.bottle)?.sign, 'from Bo');
  });
  it('nearest in range only; a far one is skipped, not moved', () => {
    const pool = mergeRemote([W('pabcdefgh1', { x: 500 }), W('pabcdefgh2', { x: 100 })], new Set());
    assert.equal(nearestRemote(pool, 0, 0, 600)?.bottle.id, 'pabcdefgh2');
    assert.equal(nearestRemote(pool, 0, 0, 50), null);
  });
});

describe('bottle outbox', () => {
  const run = async (status: number | null) => {
    const o = createOutbox({ storage: mem() });
    const sent: string[] = [],
      refused: string[] = [];
    handleBottles(
      o,
      {
        api: async (m: string, p: string) => {
          sent.push(`${m} ${p}`);
          return status === null
            ? null
            : {
                ok: status < 300,
                status,
                data: {},
                error: status === 409 ? 'Three bottles a day' : '',
                retryAfterMs: null,
              };
        },
      } as never,
      (s, e) => void refused.push(`${s} ${e}`),
    );
    postBottle(o, 'pabcdefgh1', ['hello'], 1, 2);
    postFound(o, 'pabcdefgh2');
    await o.drain();
    return { left: o.entries().length, sent, refused };
  };
  it('offline throws wait and stay queued', async () => {
    const r = await run(null);
    assert.equal(r.left, 2);
    assert.deepEqual(r.sent, ['POST /v1/bottles']); // stops at the first retry, keeping order
  });
  it('sent once online; final refusals (cap, land, taken) are dropped', async () => {
    assert.deepEqual(await run(200), {
      left: 0,
      sent: ['POST /v1/bottles', 'POST /v1/bottles/pabcdefgh2/found'],
      refused: [],
    });
    const r = await run(409);
    assert.equal(r.left, 0);
    assert.deepEqual(r.refused.slice(0, 1), ['409 Three bottles a day']); // the player is told
    assert.equal((await run(500)).left, 2);
  });
});
