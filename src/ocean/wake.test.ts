/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WAKE_LIFE, WAKE_N, createWake, packWake, pushWake, wakeLife } from './wake.ts';

test('ring buffer wraps and overwrites the oldest point', () => {
  const w = createWake();
  const ring = WAKE_N - 1; // last uniform slot is the live bow point
  for (let i = 0; i < ring + 3; i++) pushWake(w, 0, -i * 5, 0, 5, i);
  assert.equal(w.head, 3);
  assert.equal(w.t[0], ring); // slot 0 was overwritten by push number ring
});

test('life decays to 0 after WAKE_LIFE and is packed', () => {
  const w = createWake();
  pushWake(w, 0, 0, 0, 5, 10);
  assert.equal(wakeLife(w, 0, 10), 1);
  assert.ok(Math.abs(wakeLife(w, 0, 10 + WAKE_LIFE / 2) - 0.5) < 1e-12);
  assert.equal(wakeLife(w, 0, 10 + WAKE_LIFE), 0);
  const out = new Float32Array(WAKE_N * 4);
  packWake(w, 10 + WAKE_LIFE + 1, out);
  for (let i = 0; i < WAKE_N - 1; i++) assert.equal(out[i * 4 + 2], 0); // the last slot is the always-live bow point
});

test('packWake subtracts the origin; newest trail point before the live bow point', () => {
  const w = createWake();
  pushWake(w, 1e6 + 10, -750000, 0, 5, 0);
  const out = new Float32Array(WAKE_N * 4);
  packWake(w, 0, out, 1e6, -750000);
  const k = (WAKE_N - 2) * 4,
    b = (WAKE_N - 1) * 4;
  assert.ok(Math.abs(out[k]! - 10) < 2 && Math.abs(out[k + 1]!) < 2);
  assert.equal(out[k + 2], 1);
  assert.ok(Math.abs(out[b]! - 10) < 2 && out[b + 2] === 1);
});

test('trail starts at the bow, ahead of the boat centre', () => {
  const w = createWake();
  pushWake(w, 0, 0, 0, 5, 0); // yaw 0: forward is -z
  assert.ok(w.z[0]! < -1 && Math.abs(w.x[0]!) < 1e-9);
  assert.ok(w.s[0]! > 0 && w.s[0]! <= 1);
});
