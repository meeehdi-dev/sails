/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HULL_R } from '../boat/physics.ts';
import { islandsNear, islandsInCell } from '../world/gen.ts';
import { GROUND, SHORE } from '../world/shore.ts';
import {
  OPEN_PAD,
  createPoemTracker,
  nearOf,
  poemOf,
  type Poem,
  type PoemEvent,
  type Step,
  type StepType,
} from './poem.ts';

const CITIES_PER_SEED = 3;
const cityIds = (seed: number, n: number): string[] => {
  const out: string[] = [];
  for (let cz = -12; cz < 12 && out.length < n; cz++)
    for (let cx = -12; cx < 12 && out.length < n; cx++)
      for (const i of islandsInCell(cx, cz, seed)) if (i.city) out.push(i.id);
  return out;
};
const sweep: { seed: number; f: Poem }[] = [];
for (let seed = 1; seed <= 200; seed++)
  for (const id of cityIds(seed, CITIES_PER_SEED)) {
    const f = poemOf(id, seed, null);
    if (f) sweep.push({ seed, f });
  }

test('poems are deterministic and null for non-cities', () => {
  const id = cityIds(5, 1)[0]!;
  assert.deepEqual(poemOf(id, 5, null), poemOf(id, 5, null));
  assert.equal(poemOf('0,0,9', 5, null), null);
  assert.equal(poemOf('junk', 5, null), null);
});

test('200 seeds: most cities have a 3-5 step poem of distinct islands within 3 cells', () => {
  assert.ok(sweep.length >= 200 * CITIES_PER_SEED * 0.9, `only ${sweep.length} poems`);
  for (const { seed, f } of sweep) {
    assert.ok(f.steps.length >= 3 && f.steps.length <= 5);
    const [hx, hz] = f.cityId.split(',').map(Number) as [number, number];
    const seen = new Set<string>([f.cityId.slice(0, f.cityId.lastIndexOf(','))]);
    for (const s of f.steps) {
      if (s.island) {
        const cell = s.island.id.slice(0, s.island.id.lastIndexOf(','));
        assert.ok(!seen.has(cell), `${f.cityId}: island reused`);
        seen.add(cell);
        const [cx, cz] = cell.split(',').map(Number) as [number, number];
        assert.ok(Math.abs(cx - hx) <= 3 && Math.abs(cz - hz) <= 3);
      }
      if (s.type === 'carry') {
        assert.ok(s.dest && s.dest.id !== f.cityId && s.dest.theme !== f.city.theme);
        seen.add(s.dest.id.slice(0, s.dest.id.lastIndexOf(',')));
      }
      if (s.type === 'thread') {
        const [a, b] = s.parts as [Step['parts'][0], Step['parts'][0]];
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        assert.ok(d >= 1.12 * GROUND * (a.r + b.r) + 2 * HULL_R);
      }
      if (s.type === 'bearing') {
        assert.ok(s.dir && s.n >= 2 && s.n <= 5);
        assert.equal(islandsNear(s.x, s.z, OPEN_PAD, seed, []).length, 0);
      }
    }
    assert.equal(islandsNear(f.finale.x, f.finale.z, OPEN_PAD, seed, []).length, 0, 'finale in open water');
  }
});

test('every thread gap is sailable', () => {
  let n = 0;
  for (const { f } of sweep)
    for (const s of f.steps)
      if (s.type === 'thread') {
        n++;
        const [a, b] = s.parts as [Step['parts'][0], Step['parts'][0]];
        // the midpoint is clear of both grounding circles
        assert.ok(Math.hypot(s.x - a.x, s.z - a.z) > 1.12 * GROUND * a.r + HULL_R);
        assert.ok(Math.hypot(s.x - b.x, s.z - b.z) > 1.12 * GROUND * b.r + HULL_R);
      }
  assert.ok(n > 0, 'no thread steps in the sweep');
});

test('step types appear across the sweep', () => {
  const seen = new Set<StepType>();
  for (const { f } of sweep) for (const s of f.steps) seen.add(s.type);
  for (const t of ['reach', 'thread', 'circle', 'lagoon', 'bearing', 'carry'] as const) assert.ok(seen.has(t), t);
});

// ---- tracker: synthetic steps ----
const base: Step = {
  type: 'reach',
  x: 0,
  z: 0,
  rad: 50,
  form: null,
  island: null,
  parts: [],
  dir: null,
  n: 0,
  dest: null,
  near: null,
  port: null,
};
const mk = (steps: Partial<Step>[]): Poem => ({
  cityId: 'c',
  city: { id: 'c', name: 'C', theme: 'celtic', x: 0, z: 0 },
  steps: steps.map((s) => ({ ...base, ...s })),
  finale: { x: 1000, z: 0, rad: 25, near: null, port: null },
});
const run = (f: Poem, pts: [number, number][]): PoemEvent[] => {
  const t = createPoemTracker();
  t.hear(f);
  const out: PoemEvent[] = [];
  for (const [x, z] of pts) {
    const e = t.update(x, z, null);
    if (e) out.push({ ...e });
  }
  return out;
};

test('reach solves within shore + 40 m of a lobe', () => {
  const f = mk([{ type: 'reach', parts: [{ x: 100, z: 0, r: 10 }] }]);
  assert.equal(run(f, [[100 + 10 * SHORE + 50, 0]]).length, 0);
  assert.equal(run(f, [[100 + 10 * SHORE + 30, 0]])[0]?.kind, 'step');
});

test('thread needs a crossing through the gap', () => {
  const parts = [
    { x: -30, z: 0, r: 5 },
    { x: 30, z: 0, r: 5 },
  ];
  const f = mk([{ type: 'thread', parts }]);
  assert.equal(
    run(f, [
      [0, -20],
      [0, -10],
      [0, -1],
    ]).length,
    0,
  );
  assert.equal(
    run(f, [
      [0, -10],
      [0, 10],
    ])[0]?.kind,
    'step',
  );
  assert.equal(
    run(f, [
      [-30, -10],
      [-30, 10],
    ]).length,
    0,
    'through an island is not a gap',
  );
});

test('circle needs a full lap', () => {
  const f = mk([{ type: 'circle', x: 0, z: 0, rad: 100 }]);
  const lap = (k: number): [number, number][] =>
    Array.from({ length: k + 1 }, (_, i) => [
      80 * Math.cos((i / 40) * 2 * Math.PI),
      80 * Math.sin((i / 40) * 2 * Math.PI),
    ]);
  assert.equal(run(f, lap(30)).length, 0);
  assert.equal(run(f, lap(41))[0]?.kind, 'step');
});

test('lagoon, bearing and finale', () => {
  const f = mk([
    { type: 'lagoon', x: 0, z: 0, rad: 20 },
    { type: 'bearing', x: 300, z: 0, rad: 30, dir: 'E', n: 3 },
  ]);
  const ev = run(f, [
    [0, 0],
    [150, 0],
    [300, 0],
    [900, 0],
    [1000, 0],
  ]);
  assert.deepEqual(
    ev.map((e) => [e.kind, e.index]),
    [
      ['step', 0],
      ['step', 1],
      ['found', 2],
    ],
  );
});

test('carry fires on the discovery event at the destination only', () => {
  const f = mk([{ type: 'carry', dest: { id: 'd', name: 'D', theme: 'fjord', x: 0, z: 0 } }]);
  const t = createPoemTracker();
  t.hear(f);
  assert.equal(t.update(0, 0, { kind: 'discovered', id: 'x' }), null);
  assert.equal(t.update(0, 0, { kind: 'discovered', id: 'd' })?.kind, 'step');
});

test('setProgress restores solved and found', () => {
  const f = mk([{ type: 'reach', parts: [{ x: 5000, z: 0, r: 10 }] }]);
  const t = createPoemTracker();
  t.hear(f);
  t.setProgress(f, 1, false);
  assert.equal(t.stateOf('c')?.solved, 1);
  assert.equal(t.update(1000, 0, null)?.kind, 'found');
  assert.equal(t.update(1000, 0, null), null);
});

test('two poems solving on the same frame both emit, one frame apart', () => {
  const parts = [
    { x: -30, z: 0, r: 5 },
    { x: 30, z: 0, r: 5 },
  ];
  const a = { ...mk([{ type: 'reach', parts: [{ x: 0, z: 45, r: 1 }] }]), cityId: 'a' };
  const b = { ...mk([{ type: 'thread', parts }]), cityId: 'b' };
  const t = createPoemTracker();
  t.hear(a);
  t.hear(b);
  t.update(0, -20, null); // thread: previous position south of the gap
  assert.equal(t.update(0, 10, null)?.cityId, 'a'); // reach fires first, the crossing must not be lost
  assert.equal(t.update(0, 11, null)?.cityId, 'b');
});

const cref = (id: string, x: number, z: number) => ({ id, name: id, theme: 'celtic' as const, x, z });

test('nearOf: range, ambiguity, 1.5x boundary', () => {
  assert.equal(nearOf(0, 0, []), null);
  assert.equal(nearOf(0, 0, [cref('far', 1900, 0)]), null);
  assert.equal(nearOf(0, 0, [cref('a', 1000, 0)])?.id, 'a');
  assert.equal(nearOf(0, 0, [cref('a', 1000, 0), cref('b', 0, 1000)]), null);
  assert.equal(nearOf(0, 0, [cref('a', 1000, 0), cref('b', 0, -1499)]), null);
  assert.equal(nearOf(0, 0, [cref('a', 1000, 0), cref('b', 0, -1500)])?.id, 'a');
  assert.equal(nearOf(0, 0, [cref('b', 0, -1500), cref('a', 1000, 0)])?.id, 'a');
});

const cellOf = (id: string): string => id.slice(0, id.lastIndexOf(','));
/** Independent guarded nearest city to (x, z). */
const nearestCity = (x: number, z: number, seed: number) =>
  nearOf(
    x,
    z,
    islandsNear(x, z, 1.5 * 1852, seed, [])
      .filter((i) => i.city)
      .map((i) => cref(i.id, i.x, i.z)),
  );
const hasCity = (id: string, seed: number): boolean => {
  const [cx, cz] = cellOf(id).split(',').map(Number) as [number, number];
  return islandsInCell(cx, cz, seed).some((i) => i.city);
};

test('near (A) and port (B) clue cities: guarded nearest, never a self-clue, never on carry/bearing', () => {
  const count = { near: 0, noNear: 0, port: 0, noPort: 0, ownNull: 0, step0: 0 };
  for (const { seed, f } of sweep) {
    const items = [
      ...f.steps.map((s, i) => ({ s, i, near: s.near, port: s.port })),
      { s: null, i: f.steps.length, near: f.finale.near, port: f.finale.port },
    ];
    for (const { s, i, near, port } of items) {
      const last = f.steps[i - 1];
      if (s && !s.island) {
        assert.equal(near, null);
        assert.equal(port, null);
        continue;
      }
      const x = s ? s.x : f.finale.x,
        z = s ? s.z : f.finale.z;
      // A
      if (s && hasCity(s.island!.id, seed)) {
        assert.equal(near, null, `${f.cityId}: own-city island still has a near clue`);
        count.ownNull++;
      } else assert.equal(near?.id ?? null, nearestCity(x, z, seed)?.id ?? null, `${f.cityId}: near`);
      if (near) {
        assert.ok(Math.hypot(near.x - x, near.z - z) <= 1852);
        if (s) assert.notEqual(cellOf(near.id), cellOf(s.island!.id));
        count.near++;
      } else count.noNear++;
      // B
      if (!last) {
        assert.equal(port, null, `${f.cityId}: port on step 0`);
        count.step0++;
        continue;
      }
      const want = nearestCity(last.x, last.z, seed);
      const ok = want && want.id !== last.dest?.id && (!s || cellOf(want.id) !== cellOf(s.island!.id)) ? want.id : null;
      assert.equal(port?.id ?? null, ok, `${f.cityId}: port`);
      if (port) {
        assert.ok(Math.hypot(port.x - last.x, port.z - last.z) <= 1852);
        assert.notEqual(port.id, last.dest?.id, `${f.cityId}: harbour is the previous mark`);
        count.port++;
      } else count.noPort++;
    }
  }
  for (const [k, v] of Object.entries(count)) assert.ok(v > 0, `${k} never occurs: ${JSON.stringify(count)}`);
});
