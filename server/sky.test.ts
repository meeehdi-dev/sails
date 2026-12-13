import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { starCount, TWINKLE_EVERY, twinkleAt, twinkleEnv, constellation } from '../src/sky/constellations.ts';
import { makeWeather, weatherAt } from '../src/sky/weather.ts';
import { WORLD_EPOCH_MS } from '../src/world/clock.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import { openDb } from './db.ts';
import { currentK, placeStar, skyOf } from './sky.ts';

const W = makeWeather();
/** A receipt time (ms) where `twinkleAt` for constellation k says star i shines, given the found mask. */
function when(k: number, mask: number, from = 20 * 86_400): { ms: number; i: number } {
  const c = constellation(k, WORLD_SEED);
  for (let t = from; ; t++) {
    if (twinkleEnv(t) < 0.99) continue;
    weatherAt(t, WORLD_SEED, W);
    const i = twinkleAt(t, c, mask, W);
    if (i >= 0 && twinkleAt(t - 6, c, mask, W) === i && twinkleAt(t + 6, c, mask, W) === i)
      return { ms: WORLD_EPOCH_MS + t * 1000, i };
  }
}
const setup = () => {
  const db = openDb(':memory:');
  const mk = (id: string) => (db.createPlayer({ id, name: id }, `t${id}`, `r${id}`, 1), id);
  return { db, a: mk('ada'), b: mk('bo') };
};

describe('sky finds', () => {
  it('accepts a twinkling star of the current k; first wins; others get 409', () => {
    const { db, a, b } = setup();
    const { ms, i } = when(0, 0);
    assert.deepEqual(placeStar(db, a, { k: 0, i }, ms), { ok: true, completed: false });
    assert.deepEqual(placeStar(db, a, { k: 0, i }, ms), { ok: true, completed: false }); // retry by the finder
    const r = placeStar(db, b, { k: 0, i }, ms);
    assert.ok(!r.ok && r.status === 409);
    const s = skyOf(db, b);
    assert.deepEqual(
      s.found.map((f) => [f.k, f.i, f.by, f.you]),
      [[0, i, 'ada', false]],
    );
    assert.equal(skyOf(db, a).found[0]!.you, true);
  });
  it('rejects a star that is not the twinkling one, bad bounds and other constellations', () => {
    const { db, a } = setup();
    const { ms, i } = when(0, 0);
    const other = (i + 1) % starCount(0, WORLD_SEED);
    for (const body of [
      { k: 0, i: other },
      { k: 1, i },
      { k: 0, i: -1 },
      { k: 0, i: starCount(0, WORLD_SEED) },
      { k: 0, i: 1.5 },
      { k: -1, i: 0 },
      { k: '0', i: 0 },
      {},
    ]) {
      const r = placeStar(db, a, body, ms);
      assert.ok(!r.ok && r.status === 422, JSON.stringify(body));
    }
    assert.equal(skyOf(db, a).found.length, 0);
  });
  it('rejects outside any twinkle window (day, between slots) unless SKY_DEBUG', () => {
    const { db, a } = setup();
    const { ms } = when(0, 0);
    const off = ms + TWINKLE_EVERY * 1000 * 0.5 + 100_000;
    const r = placeStar(db, a, { k: 0, i: 0 }, off - (off % 1000) + 7_000_000);
    assert.ok(!r.ok && r.status === 422);
    assert.ok(placeStar(db, a, { k: 0, i: 3 }, ms - 1_000_000, true).ok);
  });
  it('one find per slot for everyone, even for a different star of the same window', () => {
    const { db, a, b } = setup();
    const { ms, i } = when(0, 0);
    assert.ok(placeStar(db, a, { k: 0, i }, ms).ok);
    const r = placeStar(db, b, { k: 0, i: (i + 1) % starCount(0, WORLD_SEED) }, ms + 2000);
    assert.ok(!r.ok && r.status === 422);
    assert.equal(skyOf(db, a).found.length, 1);
    const next = when(0, 1 << i, ms / 1000 - 1_767_225_600 + TWINKLE_EVERY); // the next slot is fine
    assert.ok(placeStar(db, b, { k: 0, i: next.i }, next.ms).ok);
  });
  it('`at` must be recent and may not back-fill before the newest find', () => {
    const { db, a } = setup();
    const { ms, i } = when(0, 0);
    assert.ok(placeStar(db, a, { k: 0, i, at: ms }, ms + 3_000).ok); // a few seconds late: fine
    const later = when(0, 1 << i, ms / 1000 - 1_767_225_600 + TWINKLE_EVERY);
    // an old `at` (older than 1 h) is refused outright
    const old = placeStar(db, a, { k: 0, i: later.i, at: later.ms - 2 * 3_600_000 }, later.ms);
    assert.ok(!old.ok && old.status === 422);
    // posting the earlier find after a later one (not within the few seconds) is refused
    assert.ok(placeStar(db, a, { k: 0, i: later.i, at: later.ms }, later.ms).ok);
    const { db: d2, a: a2 } = setup();
    assert.ok(placeStar(d2, a2, { k: 0, i: later.i, at: later.ms }, later.ms + 60_000).ok);
    const back = placeStar(d2, a2, { k: 0, i, at: ms }, later.ms + 60_000);
    assert.ok(!back.ok && back.status === 422);
    assert.ok(!placeStar(d2, a2, { k: 0, i: 0, at: 'x' }, ms).ok);
  });
  it('completing a constellation advances k for everyone', () => {
    const { db, a, b } = setup();
    const n = starCount(0, WORLD_SEED);
    let mask = 0,
      from = 20 * 86_400;
    for (let j = 0; j < n; j++) {
      const { ms, i } = when(0, mask, from);
      from = (ms - WORLD_EPOCH_MS) / 1000 + TWINKLE_EVERY;
      const r = placeStar(db, j % 2 ? a : b, { k: 0, i }, ms);
      assert.ok(r.ok, `star ${j}`);
      assert.equal(r.ok && r.completed, j === n - 1);
      mask |= 1 << i;
      assert.equal(currentK(db), j === n - 1 ? 1 : 0);
    }
    const s = skyOf(db, a);
    assert.equal(s.k, 1);
    assert.equal(s.found.length, 0);
    assert.deepEqual(
      s.completed.map((d) => [d.k, d.name, d.mine]),
      [[0, constellation(0, WORLD_SEED).name, Math.floor(n / 2)]],
    );
    assert.equal(skyOf(db, b).completed[0]!.mine, Math.ceil(n / 2));
    const old = placeStar(db, db.skyFind(0, 0)!.playerId === a ? b : a, { k: 0, i: 0 }, 1, true);
    assert.ok(!old.ok && old.status === 409); // already found
    const { ms, i } = when(1, 0, from);
    assert.ok(placeStar(db, a, { k: 1, i }, ms).ok);
  });
});
