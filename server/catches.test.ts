import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SPECIES } from '../src/fishing/species.ts';
import { WORLD_EPOCH_MS } from '../src/world/clock.ts';
import { biteable, fishOf, recordCatch } from './catches.ts';
import { openDb } from './db.ts';

const setup = () => {
  const db = openDb(':memory:');
  for (const n of ['ada', 'bo']) db.createPlayer({ id: n, name: n }, `tok-${n}`, `rec-${n}`, 1);
  return { db, a: 'ada', b: 'bo' };
};
const common = SPECIES.find((s) => s.rarity === 'common')!;
const legend = SPECIES.find((s) => s.rarity === 'legend' && s.when.hours && s.when.moons)!;
/** A world time (ms) where the legend can bite, and one where it cannot (both ±30 s clear). */
const scan = (want: boolean): number => {
  for (let t = WORLD_EPOCH_MS + 30 * 86_400_000; ; t += 60_000)
    if (biteable(legend.id, t) === want && [-60_000, 60_000].every((d) => biteable(legend.id, t + d) === want))
      return t;
};
const NOW = WORLD_EPOCH_MS + 40 * 86_400_000;
const id = (n: number): string => `catch-id-${n}`;
const mid = (s: (typeof SPECIES)[number]): number => Math.round((s.cm[0] + s.cm[1]) / 2);

const legends = SPECIES.filter((x) => x.rarity === 'legend');

describe('catches', () => {
  it('first-catch credit of a conditional or legend needs a live position; the catch still counts', () => {
    const { db, a, b } = setup();
    const t = scan(true);
    const body = (n: number) => ({ id: id(n), species: legend.id, size: mid(legend) });
    assert.deepEqual(recordCatch(db, a, body(1), t, false), { ok: true, first: false, count: 1 });
    assert.deepEqual(fishOf(db, a).fish[0], { id: legend.id, count: 1, you: false }); // counted, nobody first yet
    assert.deepEqual(recordCatch(db, b, body(2), t, true), { ok: true, first: true, count: 2 });
    assert.equal(fishOf(db, b).fish[0]!.first?.by, 'bo');
    assert.deepEqual(recordCatch(db, a, body(1), t, false), { ok: true, first: false, count: 2 }); // retry: stable first, current count
  });
  it('a player is first for at most one legend per 2 h; the others still count', () => {
    const { db, a } = setup();
    const t = scan(true);
    const other = legends.find((l) => l.id !== legend.id && biteable(l.id, t));
    assert.ok(other, 'a second legend can bite at the same time');
    assert.deepEqual(recordCatch(db, a, { id: id(1), species: legend.id, size: mid(legend) }, t, true), {
      ok: true,
      first: true,
      count: 1,
    });
    assert.deepEqual(recordCatch(db, a, { id: id(2), species: other.id, size: mid(other) }, t + 60_000, true), {
      ok: true,
      first: false,
      count: 1,
    });
    assert.equal(fishOf(db, a).fish.find((f) => f.id === other.id)!.first, undefined);
  });
  it('first wins, counts every landed fish, idempotent by id', () => {
    const { db, a, b } = setup();
    const body = (n: number) => ({ id: id(n), species: common.id, size: mid(common) });
    assert.deepEqual(recordCatch(db, a, body(1), NOW, true), { ok: true, first: true, count: 1 });
    assert.deepEqual(recordCatch(db, a, body(1), NOW, true), { ok: true, first: true, count: 1 }); // retry
    assert.deepEqual(recordCatch(db, b, body(2), NOW, true), { ok: true, first: false, count: 2 });
    assert.deepEqual(recordCatch(db, a, { ...body(3), size: common.cm[1] }, NOW, true), {
      ok: true,
      first: false,
      count: 3,
    });
    const mine = fishOf(db, a).fish,
      theirs = fishOf(db, b).fish;
    assert.deepEqual(mine, [
      {
        id: common.id,
        count: 3,
        first: { by: 'ada', at: Math.floor(NOW / 86_400_000) * 86_400_000 },
        you: true,
      },
    ]);
    assert.equal(theirs[0]!.you, false);
    assert.equal(JSON.stringify(mine).includes('"ada"'), true);
    assert.equal(JSON.stringify(mine).includes('player'), false);
  });
  it('a catch id belongs to its player and species', () => {
    const { db, a, b } = setup();
    recordCatch(db, a, { id: id(1), species: common.id, size: mid(common) }, NOW, true);
    const r = recordCatch(db, b, { id: id(1), species: common.id, size: mid(common) }, NOW, true);
    assert.ok(!r.ok && r.status === 409);
  });
  it('rejects unknown species, bad ids, sizes and times', () => {
    const { db, a } = setup();
    const ok = { id: id(1), species: common.id, size: mid(common) };
    for (const body of [
      { ...ok, species: 'kraken' },
      { ...ok, species: 7 },
      { ...ok, id: 'short' },
      { ...ok, id: 5 },
      { ...ok, size: common.cm[0] - 1 },
      { ...ok, size: common.cm[1] + 1 },
      { ...ok, size: 9.5 },
      { ...ok, size: '9' },
      { ...ok, at: 'now' },
      { ...ok, at: NOW - 8 * 86_400_000 },
    ]) {
      const r = recordCatch(db, a, body, NOW, true);
      assert.ok(!r.ok && r.status === 422, JSON.stringify(body));
    }
    assert.equal(fishOf(db, a).fish.length, 0);
  });
  it('a legend is judged against the shared clock at the claimed time', () => {
    const { db, a } = setup();
    const good = scan(true),
      bad = scan(false);
    const body = (n: number, at?: number) => ({
      id: id(n),
      species: legend.id,
      size: mid(legend),
      ...(at ? { at } : {}),
    });
    const no = recordCatch(db, a, body(1), bad, true);
    assert.ok(!no.ok && no.status === 422);
    assert.deepEqual(recordCatch(db, a, body(2), good, true), { ok: true, first: true, count: 1 });
    // posted a little later with the time it happened: judged then
    assert.equal(recordCatch(db, a, body(3, good), good + 600_000, true).ok, true);
    // too old to judge, or claiming a time when it cannot bite
    const old = recordCatch(db, a, body(4, good), good + 2 * 3_600_000, true);
    assert.ok(!old.ok && old.status === 422);
    const lie = recordCatch(db, a, body(5, bad), good, true);
    assert.ok(!lie.ok && lie.status === 422);
    // the dev switch skips only the conditions
    assert.equal(recordCatch(db, a, body(6), bad, true, true).ok, true);
  });
  it('a common fish ignores conditions and may be posted days late', () => {
    const { db, a } = setup();
    const r = recordCatch(
      db,
      a,
      { id: id(1), species: common.id, size: mid(common), at: NOW - 3 * 86_400_000 },
      NOW,
      true,
    );
    assert.ok(r.ok);
  });
});
