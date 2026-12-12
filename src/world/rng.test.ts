/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellRng, hash3, mulberry32, noise3, parseSeed, seedFromString } from './rng.ts';

test('hash3 is deterministic, uint32, and sensitive to every input', () => {
  assert.equal(hash3(1, 2, 3), hash3(1, 2, 3));
  const base = hash3(1, 2, 3);
  assert.ok(Number.isInteger(base) && base >= 0 && base < 2 ** 32);
  assert.notEqual(base, hash3(2, 2, 3));
  assert.notEqual(base, hash3(1, 3, 3));
  assert.notEqual(base, hash3(1, 2, 4));
  assert.notEqual(hash3(-1, 0, 0), hash3(1, 0, 0));
});

test('hash3 is roughly uniform over a grid', () => {
  let sum = 0;
  const n = 4000;
  for (let i = 0; i < n; i++) sum += hash3(i % 63, (i / 63) | 0, 7) / 2 ** 32;
  assert.ok(Math.abs(sum / n - 0.5) < 0.03, `mean ${sum / n}`);
});

test('mulberry32 / cellRng: same seed same stream, values in [0,1)', () => {
  const a = mulberry32(5),
    b = mulberry32(5);
  for (let i = 0; i < 100; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
  assert.equal(cellRng(3, -4, 9)(), cellRng(3, -4, 9)());
  assert.notEqual(cellRng(3, -4, 9)(), cellRng(3, -4, 10)());
});

test('parseSeed: integers verbatim, strings hashed', () => {
  assert.equal(parseSeed('42'), 42);
  assert.equal(parseSeed('4294967295'), 4294967295);
  assert.equal(parseSeed('hello'), seedFromString('hello'));
  assert.notEqual(parseSeed('hello'), parseSeed('world'));
  assert.equal(parseSeed('99999999999'), seedFromString('99999999999')); // too big: hashed
});

test('noise3 is deterministic, in [0, 1), continuous, and seeded', () => {
  assert.equal(noise3(1.3, 2.7, -4.1, 5), noise3(1.3, 2.7, -4.1, 5));
  assert.notEqual(noise3(1.3, 2.7, -4.1, 5), noise3(1.3, 2.7, -4.1, 6));
  for (let i = 0; i < 500; i++) {
    const x = i * 0.137 - 30,
      n = noise3(x, x * 0.5, -x, 1);
    assert.ok(n >= 0 && n < 1);
    assert.ok(Math.abs(n - noise3(x + 1e-4, x * 0.5, -x, 1)) < 1e-2, `jump at ${x}`);
  }
});
