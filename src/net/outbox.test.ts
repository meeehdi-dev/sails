import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createOutbox,
  KNOWN_KINDS,
  MAX_AGE_MS,
  MAX_TRIES,
  OUTBOX_KEY,
  sanitizeOutbox,
  type DrainResult,
} from './outbox.ts';

const mem = (): Storage => {
  const m = new Map<string, string>();
  return Object.assign(Object.create(null) as object, {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, v),
  }) as unknown as Storage;
};

test('de-duplicates by kind+key, keeping the queue position', () => {
  const o = createOutbox({ storage: mem() });
  o.enqueue('disc', 'a', 1);
  o.enqueue('disc', 'b', 2);
  o.enqueue('disc', 'a', 3);
  o.enqueue('stone', 'a', 4);
  assert.deepEqual(
    o.entries().map((e) => [e.kind, e.key, e.payload]),
    [
      ['disc', 'a', 3],
      ['disc', 'b', 2],
      ['stone', 'a', 4],
    ],
  );
});

test('capped: the oldest claim goes', () => {
  const o = createOutbox({ storage: mem(), cap: 3 });
  for (let i = 0; i < 5; i++) o.enqueue('k', String(i), i);
  assert.deepEqual(
    o.entries().map((e) => e.key),
    ['2', '3', '4'],
  );
});

test('persists and reloads; garbage is dropped', () => {
  const s = mem();
  createOutbox({ storage: s }).enqueue('k', 'x', { n: 1 });
  assert.deepEqual(
    createOutbox({ storage: s })
      .entries()
      .map((e) => e.payload),
    [{ n: 1 }],
  );
  assert.deepEqual(
    sanitizeOutbox([null, 5, { kind: 'k' }, { kind: 'k', key: 'a' }, { kind: 'k', key: 'a' }]).length,
    1,
  );
  s.setItem(OUTBOX_KEY, 'not json');
  assert.equal(createOutbox({ storage: s }).entries().length, 0);
});

test('refuses empty keys and oversized payloads', () => {
  const o = createOutbox({ storage: mem() });
  o.enqueue('', 'a', 1);
  o.enqueue('k', '', 1);
  o.enqueue('k', 'big', 'x'.repeat(5000));
  assert.equal(o.entries().length, 0);
});

test('drains in order, stops at retry, resumes after reconnect', async () => {
  const o = createOutbox({ storage: mem() });
  const sent: string[] = [];
  let up = false;
  o.setHandler('k', async (p): Promise<DrainResult> => {
    if (!up) return 'retry';
    sent.push(String(p));
    return p === 'bad' ? 'drop' : 'ok';
  });
  o.enqueue('k', '1', 'one');
  o.enqueue('k', '2', 'bad');
  o.enqueue('k', '3', 'three');
  await o.drain();
  assert.deepEqual(sent, []);
  assert.equal(o.entries().length, 3);
  up = true;
  await o.drain();
  assert.deepEqual(sent, ['one', 'bad', 'three']);
  assert.equal(o.entries().length, 0);
});

test('entries of a kind without a handler stay; a throwing handler retries later', async () => {
  const o = createOutbox({ storage: mem() });
  o.enqueue('nohandler', 'a', 1);
  o.enqueue('k', 'b', 2);
  let boom = true;
  o.setHandler('k', async () => {
    if (boom) throw new Error('x');
    return 'ok';
  });
  await o.drain();
  assert.equal(o.entries().length, 2);
  boom = false;
  await o.drain();
  assert.deepEqual(
    o.entries().map((e) => e.kind),
    ['nohandler'],
  );
});

test('a handler that keeps throwing is dropped after the attempt cap; old claims expire; enqueue notifies', async () => {
  let t = 1000;
  const o = createOutbox({ storage: mem(), now: () => t });
  let notified = 0;
  o.onEnqueue(() => notified++);
  o.enqueue('k', 'a', 1);
  o.enqueue('k', 'b', 2);
  assert.equal(notified, 2);
  let calls = 0;
  o.setHandler('k', async (p) => {
    if (p === 1) {
      calls++;
      throw new Error('x');
    }
    return 'ok';
  });
  for (let i = 0; i < MAX_TRIES - 1; i++) await o.drain();
  assert.equal(o.entries().length, 2); // still queued, and blocking 'b' (order)
  await o.drain();
  assert.equal(calls, MAX_TRIES);
  assert.equal(o.entries().length, 0); // 'a' dropped, and 'b' behind it was delivered in the same pass
  o.enqueue('k', 'old', 1);
  t += MAX_AGE_MS + 1;
  await o.drain();
  assert.equal(calls, MAX_TRIES); // expired without calling the handler
  assert.equal(o.entries().length, 0);
});

test('entries of unknown kinds are dropped on load when kinds are given', () => {
  const st = mem();
  st.setItem(
    OUTBOX_KEY,
    JSON.stringify([
      { kind: 'bottle', key: 'a' },
      { kind: 'claim', key: 'b' },
    ]),
  );
  assert.deepEqual(
    createOutbox({ storage: st, kinds: ['claim'] })
      .entries()
      .map((e) => e.kind),
    ['claim'],
  );
});

test('the removed catch kind is not known', () => {
  assert.equal(KNOWN_KINDS.includes('catch'), false);
});
