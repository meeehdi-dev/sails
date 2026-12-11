import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuiet, createTriggers, crossfade, lifeGain, makeTriggerOut, shoreGain, QUIET_EVERY, QUIET_LEN, type TriggerInput } from './mix.ts';

test('crossfade is equal power', () => {
  const p = { a: 0, b: 0 };
  for (let t = 0; t <= 1; t += 0.05) { crossfade(t, p); assert.ok(Math.abs(p.a ** 2 + p.b ** 2 - 1) < 1e-9); }
  crossfade(-1, p); assert.equal(p.a, 1); crossfade(NaN, p); assert.equal(p.a, 1);
});

test('shore gain: full near, 0 at the limit, monotonic', () => {
  assert.equal(shoreGain(0), 1); assert.equal(shoreGain(15), 1); assert.equal(shoreGain(150), 0); assert.equal(shoreGain(900), 0);
  for (let d = 0; d < 160; d += 5) assert.ok(shoreGain(d + 5) <= shoreGain(d));
});

test('life gain: needs trees, fades in from 120 m', () => {
  assert.equal(lifeGain(10, false), 0); assert.equal(lifeGain(120, true), 0); assert.equal(lifeGain(500, true), 0); assert.equal(lifeGain(30, true), 1);
  for (let d = 0; d < 130; d += 5) assert.ok(lifeGain(d + 5, true) <= lifeGain(d, true));
});

const calm: TriggerInput = { rollV: 0, yawRate: 0, sailPhi: 0.5, belly: 0.5, speed: 3, pitchV: 0 };
const run = (tr: ReturnType<typeof createTriggers>, s: TriggerInput, quiet: boolean, n: number, dt = 1 / 60) => {
  const o = makeTriggerOut(); const c = { rope: 0, flap: 0, small: 0, big: 0 };
  for (let i = 0; i < n; i++) { tr.step(dt, s, quiet, o); c.rope += +o.rope; c.flap += +o.flap; c.small += +o.small; c.big += +o.big; }
  return c;
};

test('calm sea: no triggers', () => {
  assert.deepEqual(run(createTriggers(() => 0.5), calm, false, 600), { rope: 0, flap: 0, small: 0, big: 0 });
});

test('slams fire once per cooldown, big outranks small', () => {
  const tr = createTriggers(() => 0.5);
  const small = run(tr, { ...calm, pitchV: -0.35 }, false, 60 * 3); // 3 s < 3.5 s cooldown
  assert.equal(small.small, 1);
  const tr2 = createTriggers(() => 0.5);
  const big = run(tr2, { ...calm, speed: 5, pitchV: -0.5 }, false, 60 * 5);
  assert.equal(big.big, 1); assert.equal(big.small, 0);
  assert.equal(run(createTriggers(() => 0.5), { ...calm, speed: 0.5, pitchV: -0.5 }, false, 60).small, 0); // too slow
});

test('rope creak on fast roll change, cooldown holds, quiet silences', () => {
  const tr = createTriggers(() => 0);
  const o = makeTriggerOut(); let n = 0;
  for (let i = 0; i < 60 * 5; i++) { tr.step(1 / 60, { ...calm, rollV: i % 2 ? 0.1 : -0.1 }, false, o); n += +o.rope; }
  assert.ok(n <= 1); // 5 s < 7 s min cooldown (initial 3 s) -> at most one
  assert.deepEqual(run(createTriggers(() => 0), { ...calm, pitchV: -0.5, speed: 5 }, true, 600), { rope: 0, flap: 0, small: 0, big: 0 });
});

test('quiet schedule stays within bounds', () => {
  const q = createQuiet(Math.random);
  let since = 0, len = 0, was = false;
  for (let i = 0; i < 60 * 3600 * 4; i++) {
    const now = q.update(1);
    if (now) len++; else since++;
    if (now && !was) { assert.ok(since >= QUIET_EVERY[0] - 1 && since <= QUIET_EVERY[1] + 1, `gap ${since}`); since = 0; len = 0; }
    if (!now && was) assert.ok(len >= QUIET_LEN[0] - 1 && len <= QUIET_LEN[1] + 1, `len ${len}`);
    was = now;
  }
});
