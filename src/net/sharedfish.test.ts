import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CATCH_ID_RE, parseCatchAck, parseFishRes } from '../shared/fish.ts';
import {
  applyAck,
  firstNoteTarget,
  handleCatches,
  mergeFish,
  newCatchId,
  postCatch,
  type WorldFish,
} from './sharedfish.ts';
import { createOutbox } from './outbox.ts';

const wire = (id: string, extra: object = {}) => ({
  id,
  count: 3,
  biggest: 20,
  first: { by: 'Bo', at: 86_400_000 },
  you: false,
  ...extra,
});

describe('fish wire', () => {
  it('parses, skipping junk, unknown species and duplicates', () => {
    const r = parseFishRes({
      fish: [wire('pebble-minnow'), wire('kraken'), wire('pebble-minnow'), wire('sunny-sardine', { count: 0 }), 5],
    })!;
    assert.deepEqual(
      r.fish.map((f) => f.id),
      ['pebble-minnow'],
    );
    assert.equal(parseFishRes({}), null);
    assert.equal(parseFishRes({ fish: [wire('pebble-minnow', { first: { by: '', at: 1 } })] })!.fish.length, 0);
  });
  it('parses an ack', () => {
    assert.deepEqual(parseCatchAck({ first: true, count: 2 }), { first: true, count: 2 });
    assert.equal(parseCatchAck({ first: 'y' }), null);
  });
  it('makes valid ids', () => assert.match(newCatchId(), CATCH_ID_RE));
  it('a fetch replaces the view; an ack folds in', () => {
    const w: WorldFish = new Map();
    mergeFish(w, parseFishRes({ fish: [wire('pebble-minnow')] })!);
    applyAck(w, 'pebble-minnow', { first: false, count: 4 }, 'Ada', 5);
    assert.equal(w.get('pebble-minnow')!.count, 4);
    applyAck(w, 'sunny-sardine', { first: true, count: 1 }, 'Ada', 86_400_000 * 2 + 5);
    assert.deepEqual(w.get('sunny-sardine')!.first, { by: 'Ada', at: 86_400_000 * 2 });
    assert.equal(w.get('sunny-sardine')!.you, true);
    applyAck(w, 'drift-mackerel', { first: false, count: 9 }, 'Ada', 5); // unknown, not first: wait for a fetch
    assert.equal(w.has('drift-mackerel'), false);
    mergeFish(w, parseFishRes({ fish: [] })!);
    assert.equal(w.size, 0);
  });
});

describe('first note', () => {
  it('goes on the card of the same catch only, else a banner', () => {
    assert.equal(firstNoteTarget('c1', 'c1'), 'card');
    assert.equal(firstNoteTarget('c2', 'c1'), 'banner'); // another fish is on the card
    assert.equal(firstNoteTarget(null, 'c1'), 'banner');
  });
  it('an ack that is first takes the species even before a fetch', () => {
    const w: WorldFish = new Map();
    applyAck(w, 'pebble-minnow', { first: true, count: 1 }, 'Ada', 5);
    assert.equal(w.get('pebble-minnow')!.you, true);
  });
});

describe('catch outbox', () => {
  const mk = (api: (m: string, p: string, b?: unknown) => Promise<unknown>) => {
    const outbox = createOutbox({ storage: null });
    const seen: unknown[] = [];
    handleCatches(outbox, { api } as never, (id, sp, ack) => seen.push([id, sp, ack]));
    postCatch(outbox, 'c1234567890', 'pebble-minnow', 8, 5);
    return { outbox, seen };
  };
  it('delivers once, reports the ack, and keeps going offline', async () => {
    let n = 0;
    const { outbox, seen } = mk(async () =>
      n++ === 0 ? null : { ok: true, status: 200, data: { first: true, count: 1 } },
    );
    await outbox.drain();
    assert.equal(outbox.entries().length, 1); // offline: kept
    await outbox.drain();
    assert.equal(outbox.entries().length, 0);
    assert.deepEqual(seen, [['c1234567890', 'pebble-minnow', { first: true, count: 1 }]]);
  });
  it('drops a refused catch quietly', async () => {
    const { outbox, seen } = mk(async () => ({ ok: false, status: 422, error: 'Not biting then' }));
    await outbox.drain();
    assert.equal(outbox.entries().length, 0);
    assert.equal(seen.length, 0);
  });
});
