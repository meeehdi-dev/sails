import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DISCOVERED_KEY } from '../discovered.ts';
import { islandsInCell } from '../world/gen.ts';
import { addBonus, collectStamps, loadBonus, sanitizeBonus } from './stamps.ts';

const mem = (): Storage => {
  const data: Record<string, string> = {};
  return {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
  } as unknown as Storage;
};

test('bonus sanitizer drops junk and duplicates, keeps valid ink', () => {
  const out = sanitizeBonus([
    { kind: 'secret', id: 'a', at: 5 },
    { kind: 'secret', id: 'a', at: 9 },
    { kind: 'request', id: 'old', at: 1 },
    { kind: 'bottle', id: 'old', at: 1 },
    { kind: 'nope', id: 'b', at: 1 },
    { kind: 'festival', id: 'f', at: 2, ink: '#c9a227' },
    { kind: 'secret', id: 's', at: 3, ink: 'red' },
    { kind: 'secret', id: '', at: 3 },
    { kind: 'secret', id: 'r', at: -1 },
    { kind: 'secret', id: 'big', at: 8.64e15 + 1 },
    null,
  ]);
  assert.deepEqual(out, [
    { kind: 'secret', id: 'a', at: 5 },
    { kind: 'festival', id: 'f', at: 2, ink: '#c9a227' },
    { kind: 'secret', id: 's', at: 3 },
  ]);
  assert.deepEqual(sanitizeBonus('x'), []);
});

test('addBonus is once per kind and id', () => {
  const s = mem();
  assert.equal(addBonus({ kind: 'festival', id: 'a', at: 1 }, s), true);
  assert.equal(addBonus({ kind: 'festival', id: 'a', at: 2 }, s), false);
  assert.equal(addBonus({ kind: 'secret', id: 'a', at: 2 }, s), true);
  assert.equal(loadBonus(s).length, 2);
});

test('collect: city stamps (legacy undated kept) and bonus stamps with a world-clock hour', () => {
  const seed = 1234;
  const city = Array.from({ length: 40 }, (_, c) => c - 20)
    .flatMap((c) => islandsInCell(c, 5, seed))
    .find((i) => i.city)!;
  const s = mem();
  s.setItem(DISCOVERED_KEY, JSON.stringify({ [seed]: [city.id, 'bogus'] }));
  addBonus({ kind: 'festival', id: 'x', at: Date.UTC(2026, 0, 1, 0, 12) }, s);
  const list = collectStamps(seed, null, s);
  assert.equal(list.length, 2);
  const c = list.find((v) => v.kind === 'city')!;
  assert.deepEqual([c.at, c.hour, c.moon], [null, null, null]);
  assert.ok(c.theme && c.name);
  const f = list.find((v) => v.kind === 'festival')!;
  assert.ok(f.hour! >= 0 && f.hour! < 24 && f.moon! >= 0 && f.moon! < 1);
});
