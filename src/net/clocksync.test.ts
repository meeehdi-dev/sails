import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClockFeed, estimateOffset, loadOffset, saveOffset, type TimeSample } from './clocksync.ts';

// a sample taken with a symmetric path: server clock = local + off at the midpoint
const T = Date.UTC(2026, 5, 1);
const sample = (t0: number, rtt: number, off: number): TimeSample => ({
  t0: T + t0,
  t1: T + t0 + rtt,
  server: T + t0 + rtt / 2 + off,
});

test('midpoint offset, median of samples', () => {
  const s = [sample(1000, 40, 5000), sample(2000, 60, 5000), sample(3000, 50, 5000)];
  assert.equal(estimateOffset(s), 5000);
});

test('outliers (one slow asymmetric path) are rejected', () => {
  const s = [
    sample(0, 40, 5000),
    sample(1000, 50, 5010),
    sample(2000, 45, 4990),
    { t0: T + 3000, t1: T + 3900, server: T + 3000 + 9000 },
  ];
  const o = estimateOffset(s)!;
  assert.ok(Math.abs(o - 5000) <= 10, String(o));
});

test('unusable samples give null', () => {
  assert.equal(estimateOffset([]), null);
  assert.equal(
    estimateOffset([
      { t0: 5, t1: 4, server: 1 },
      { t0: 0, t1: 99_999, server: 1 },
      { t0: 0, t1: 1, server: NaN },
    ]),
    null,
  );
});

test('first sync of a never-synced client snaps; later targets slew without a jump', () => {
  const f = createClockFeed(null);
  f.setTarget(8000);
  assert.equal(f.step(0.016), 8000);
  f.setTarget(8000 + 4000);
  let prev = f.step(0);
  let maxStep = 0;
  for (let i = 0; i < 60 * 120; i++) {
    const v = f.step(1 / 60);
    maxStep = Math.max(maxStep, Math.abs(v - prev));
    prev = v;
  }
  assert.equal(prev, 12_000);
  assert.ok(maxStep <= 0.05 * (1000 / 60) + 1e-9, String(maxStep)); // 5% of real time: no visible jump
});

test('a stored offset starts the feed there and is slewed from', () => {
  const f = createClockFeed(2000);
  f.setTarget(2500);
  assert.ok(f.step(1) < 2100);
});

test('offset persists and garbage reads as never synced', () => {
  const d: Record<string, string> = {};
  const st = {
    getItem: (k: string) => d[k] ?? null,
    setItem: (k: string, v: string) => void (d[k] = v),
  } as unknown as Storage;
  assert.equal(loadOffset(st), null);
  saveOffset(-1234, st);
  assert.equal(loadOffset(st), -1234);
  d['sails:clockoffset'] = '{"ms":"x"}';
  assert.equal(loadOffset(st), null);
});

test('implausible server times are rejected', () => {
  const now = Date.UTC(2026, 5, 1);
  assert.equal(estimateOffset([{ t0: now, t1: now + 10, server: Date.UTC(2020, 0, 1) }]), null);
  assert.equal(estimateOffset([{ t0: now, t1: now + 10, server: now + 2 * 365 * 864e5 }]), null);
  assert.notEqual(estimateOffset([{ t0: now, t1: now + 10, server: now + 5 }]), null);
});

test('a correction over a minute snaps; a small one slews', () => {
  const f = createClockFeed(0);
  f.setTarget(120_000);
  assert.equal(f.step(0), 120_000);
  f.setTarget(120_000 + 30_000);
  assert.ok(f.step(0.1) < 125_000);
});
