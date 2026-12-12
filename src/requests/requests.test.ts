import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityById } from '../world/atlas.ts';
import { CELL, islandsInCell } from '../world/gen.ts';
import { WORLD_SEED } from '../world/state.ts';
import {
  CARGO_KINDS,
  MAX_ACTIVE,
  accept,
  citiesAround,
  deliver,
  offerFor,
  sanitizeActive,
  type OfferInput,
  type Request,
} from './requests.ts';
import { loadRequests, saveRequests, sanitizeState } from './store.ts';

const memStore = (): Storage => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, v),
  } as unknown as Storage;
};

const S = WORLD_SEED;
/** Some city with neighbours in range. */
const home = ((): string => {
  for (let cx = -20; cx < 20; cx++)
    for (let cz = -20; cz < 20; cz++) {
      const id = islandsInCell(cx, cz, S).find((i) => i.city)?.id;
      if (id && citiesAround(S, id).length >= 3) return id;
    }
  throw new Error('no city');
})();
const input = (o: Partial<OfferInput> = {}): OfferInput => ({
  seed: S,
  from: home,
  completed: 0,
  arrivals: 0,
  active: 0,
  ...o,
});
const offers = (n: number, o: Partial<OfferInput> = {}): Request[] =>
  Array.from({ length: n }, (_, i) => offerFor(input({ ...o, arrivals: i }))).filter((r): r is Request => r !== null);

test('about half of the arrivals get an offer, all cargo kinds appear', () => {
  const list = offers(400);
  assert.ok(list.length > 140 && list.length < 260, `${list.length}`);
  for (const k of CARGO_KINDS)
    assert.ok(
      list.some((r) => r.cargo === k),
      k,
    );
});

test('deterministic, and a different completed count changes the offers', () => {
  assert.deepEqual(offers(30), offers(30));
  assert.notDeepEqual(offers(30), offers(30, { completed: 1 }));
});

test('no offer at the cap', () => {
  assert.equal(offers(100, { active: MAX_ACTIVE }).length, 0);
  assert.ok(offers(100, { active: MAX_ACTIVE - 1 }).length > 0);
});

test('destination is a real city 1-4 cells away; avoid list is honoured', () => {
  const [hx, hz] = home.split(',').map(Number) as [number, number];
  for (const r of offers(200)) {
    const d = cityById(r.to, S, null)!;
    assert.ok(d, r.to);
    const ring = Math.max(Math.abs(Math.floor(d.x / CELL) - hx), Math.abs(Math.floor(d.z / CELL) - hz));
    assert.ok(ring >= 1 && ring <= 4, `${ring}`);
    assert.equal(r.phase, 'offered');
  }
  const first = offers(50)[0]!;
  assert.ok(offers(100, { avoid: [first.to] }).every((r) => r.to !== first.to));
});

test('the search circle is offset but always contains the destination', () => {
  let offset = 0;
  for (const r of offers(400)) {
    const d = cityById(r.to, S, null)!,
      off = Math.hypot(r.cx - d.x, r.cz - d.z);
    assert.ok(off + d.r <= r.r, `${off} + ${d.r} > ${r.r}`);
    if (off > 20) offset++;
  }
  assert.ok(offset > 100);
});

test('state machine: offered -> accepted -> delivered only at the destination', () => {
  const r = offers(10)[0]!;
  assert.equal(deliver(r, r.to), null); // not accepted yet
  const a = accept(r)!;
  assert.equal(a.phase, 'accepted');
  assert.equal(accept(a), null);
  assert.equal(deliver(a, r.from), null);
  const d = deliver(a, r.to)!;
  assert.equal(d.phase, 'delivered');
  assert.equal(deliver(d, r.to), null);
  assert.equal(accept(d), null);
});

test('sanitizer keeps valid accepted requests, drops the rest and caps at 3', () => {
  const ok = offers(20).map((r) => accept(r)!);
  assert.ok(ok.length > 5);
  assert.equal(sanitizeActive(ok).length, MAX_ACTIVE);
  const r = ok[0]!;
  assert.deepEqual(sanitizeActive([r, r]), [r]); // duplicate id
  assert.deepEqual(sanitizeActive([{ ...r, phase: 'offered' }]), []);
  assert.deepEqual(sanitizeActive([{ ...r, phase: 'delivered' }]), []);
  assert.deepEqual(sanitizeActive([{ ...r, cargo: 'bomb' }]), []);
  assert.deepEqual(sanitizeActive([{ ...r, id: 'anything' }]), []);
  assert.deepEqual(sanitizeActive([{ ...r, seed: S + 0.5 }]), []);
  assert.deepEqual(sanitizeActive([{ ...r, to: 'junk' }]), []);
  assert.deepEqual(sanitizeActive([{ ...r, r: 60 }]), []); // circle no longer holds the city
  assert.deepEqual(sanitizeActive([{ ...r, cx: NaN }]), []);
  assert.deepEqual(sanitizeActive(['x', null, 5, {}]), []);
  assert.deepEqual(sanitizeActive('nope'), []);
});

test('store round-trips, sanitizes counters, survives a missing storage', () => {
  const st = memStore(),
    r = accept(offers(10)[0]!)!;
  assert.ok(saveRequests({ active: [r], completed: 3, arrivals: 9 }, st));
  assert.deepEqual(loadRequests(st), { active: [r], completed: 3, arrivals: 9 });
  assert.deepEqual(sanitizeState({ active: 1, completed: -2, arrivals: 1.5 }), {
    active: [],
    completed: 0,
    arrivals: 0,
  });
  assert.deepEqual(loadRequests(null), { active: [], completed: 0, arrivals: 0 });
});
