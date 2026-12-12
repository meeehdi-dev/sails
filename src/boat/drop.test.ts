/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDropDetector } from './drop.ts';

const fall = (d: ReturnType<typeof createDropDetector>, peak: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i <= 60; i++) out.push(d.step(1 / 60, -peak * Math.sin((Math.PI * i) / 60))); // 1 s fall and landing
  return out.filter((l) => l > 0);
};

test('drop: one splash per fall on landing, scaled by fall speed, none when tiny', () => {
  const d = createDropDetector();
  assert.deepEqual(fall(d, 0.3), []);
  const soft = fall(d, 0.7),
    hard = fall(d, 2.5);
  assert.equal(soft.length, 1);
  assert.equal(hard.length, 1);
  assert.ok(soft[0]! < 0.3 && hard[0] === 1);
});

test('drop: cooldown swallows a second landing right after', () => {
  const d = createDropDetector();
  for (let i = 0; i < 10; i++) d.step(1 / 60, -1);
  assert.ok(d.step(1 / 60, 0) > 0);
  for (let i = 0; i < 5; i++) d.step(1 / 60, -1);
  assert.equal(d.step(1 / 60, 0), 0);
});

test('drop: a much harder landing beats the cooldown', () => {
  const d = createDropDetector();
  for (let i = 0; i < 10; i++) d.step(1 / 60, -0.7);
  assert.ok(d.step(1 / 60, 0) > 0);
  for (let i = 0; i < 5; i++) d.step(1 / 60, -2);
  assert.ok(d.step(1 / 60, 0) > 0);
});
