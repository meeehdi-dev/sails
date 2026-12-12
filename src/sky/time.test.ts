/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeEnvironment, makeEnvironment, type Environment } from './time.ts';

const at = (h: number): Environment => {
  const e = makeEnvironment();
  computeEnvironment(h, e);
  return e;
};
const flat = (e: Environment): number[] => [
  ...e.sunDir,
  ...e.moonDir,
  ...e.sunCol,
  ...e.moonCol,
  ...e.zenith,
  ...e.fog,
  ...e.ambient,
  e.sunIntensity,
  e.moonIntensity,
  e.stars,
  e.lampFade,
];

test('moon phase: full is brighter than new', () => {
  const at2 = (p: number): Environment => {
    const e = makeEnvironment();
    computeEnvironment(0, e, p);
    return e;
  };
  assert.ok(at2(0.5).moonIntensity > at2(0).moonIntensity);
  assert.ok(at2(0).moonIntensity > 0);
  assert.ok(Math.abs(at2(0.5).moonIllum - 1) < 1e-9);
  assert.ok(Math.abs(at2(0).moonIllum) < 1e-9);
});

test('sun is up at noon and down at midnight', () => {
  assert.ok(at(12).sunDir[1] > 0);
  assert.ok(at(0).sunDir[1] < 0);
  assert.ok(at(0).moonDir[1] > 0);
});

test('hour wraps: 0h and 24h are identical, and values are continuous across it', () => {
  assert.deepEqual(flat(at(0)), flat(at(24)));
  const a = flat(at(23.999)),
    b = flat(at(0.001));
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 1e-3));
});

test('no NaN anywhere over the day', () => {
  for (let h = -1; h <= 25; h += 0.05) for (const v of flat(at(h))) assert.ok(Number.isFinite(v));
});
