/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WAKE_LIFE, WAKE_N, createWake, packWake, pushWake, wakeLife } from './wake.ts';

test('ring buffer wraps and overwrites the oldest point', () => {
  const w = createWake();
  for (let i = 0; i < WAKE_N + 3; i++) pushWake(w, 0, -i * 5, 0, 5, i);
  assert.equal(w.head, 3);
  assert.equal(w.t[0], WAKE_N); // slot 0 was overwritten by push number WAKE_N
});

test('life decays to 0 after WAKE_LIFE and is packed', () => {
  const w = createWake();
  pushWake(w, 0, 0, 0, 5, 10);
  assert.equal(wakeLife(w, 0, 10), 1);
  assert.ok(Math.abs(wakeLife(w, 0, 10 + WAKE_LIFE / 2) - 0.5) < 1e-12);
  assert.equal(wakeLife(w, 0, 10 + WAKE_LIFE), 0);
  const out = new Float32Array(WAKE_N * 4);
  packWake(w, 10 + WAKE_LIFE + 1, out);
  for (let i = 0; i < WAKE_N; i++) assert.equal(out[i * 4 + 2], 0);
});

test('packWake subtracts the origin', () => {
  const w = createWake();
  pushWake(w, 1e6 + 10, -750000, 0, 5, 0);
  const out = new Float32Array(WAKE_N * 4);
  packWake(w, 0, out, 1e6, -750000);
  assert.ok(Math.abs(out[0]! - 10) < 2 && Math.abs(out[1]!) < 2);
});
