import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FISH_KEY, applyCatch, loadFish, recordCatch, sanitizeFish, type CatchInfo } from './log.ts';

const mem = (init: Record<string, string> = {}): Storage =>
  Object.assign(new Map(Object.entries(init)), {
    getItem(this: Map<string, string>, k: string) {
      return this.get(k) ?? null;
    },
    setItem(this: Map<string, string>, k: string, v: string) {
      this.set(k, v);
    },
  }) as unknown as Storage;
const C: CatchInfo = { id: 'pebble-minnow', cm: 9, at: 1000, hour: 7.5, place: 'Open sea', weather: 'mist' };

test('first catch, then count and biggest', () => {
  const s = mem();
  assert.deepEqual(recordCatch(C, s), { first: true, biggest: true });
  assert.deepEqual(recordCatch({ ...C, cm: 7, at: 2000 }, s), { first: false, biggest: false });
  assert.deepEqual(recordCatch({ ...C, cm: 11, at: 3000, weather: 'clear' }, s), { first: false, biggest: true });
  const [e] = loadFish(s);
  assert.equal(e!.count, 3);
  assert.equal(e!.biggest, 11);
  assert.equal(e!.at, 1000);
  assert.equal(e!.weather, 'mist');
});

test('garbage and unknown species are dropped; fields are clamped', () => {
  assert.deepEqual(sanitizeFish(null), []);
  assert.deepEqual(sanitizeFish([null, 5, 'x', { id: 'nope', at: 1, hour: 1, count: 1, biggest: 1 }]), []);
  const [e, ...rest] = sanitizeFish([
    {
      id: 'pebble-minnow',
      at: 5,
      hour: 27,
      place: '  a\n b  '.padEnd(200, 'x'),
      weather: 'hail',
      count: -4,
      biggest: 9999,
    },
    { id: 'pebble-minnow', at: 6, hour: 1, count: 1, biggest: 1 },
    { id: 'sunny-sardine', at: NaN, hour: 1, count: 1, biggest: 1 },
  ]);
  assert.equal(rest.length, 0);
  assert.equal(e!.hour, 3);
  assert.equal(e!.weather, 'clear');
  assert.equal(e!.count, 1);
  assert.equal(e!.biggest, 12 * 1.5);
  assert.ok(e!.place.length <= 48 && !e!.place.includes('\n'));
});

test('bad JSON and blocked storage never throw', () => {
  assert.deepEqual(loadFish(mem({ [FISH_KEY]: '{oops' })), []);
  assert.deepEqual(recordCatch(C, null), { first: false, biggest: false });
});

test('applyCatch mutates only its list', () => {
  const l: ReturnType<typeof loadFish> = [];
  applyCatch(l, C);
  assert.equal(l.length, 1);
});
