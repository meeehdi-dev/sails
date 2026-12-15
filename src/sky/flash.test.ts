/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flashAt, makeFlash, type Flash } from './flash.ts';

const scan = (seed: number, thunder: number, secs = 7200, step = 0.01): Flash[] => {
  const out: Flash[] = [];
  const f = makeFlash();
  for (let t = 0; t < secs; t += step) out.push({ ...flashAt(t, seed, thunder, f) });
  return out;
};

test('flash: none without thunder', () => {
  for (const f of scan(7, 0, 600, 0.1)) assert.equal(f.level, 0);
});

test('flash: deterministic, level in 0..1, dist in range, sparse', () => {
  const a = scan(7, 1),
    b = scan(7, 1);
  assert.deepEqual(a, b);
  let lit = 0;
  for (const f of a) {
    assert.ok(f.level >= 0 && f.level <= 1 && f.bolt >= 0 && f.bolt <= 1);
    if (f.level > 0.02) lit++;
    if (f.id >= 0) assert.ok(f.dist >= 600 && f.dist <= 6000);
  }
  assert.ok(lit > 0, 'strikes happen');
  assert.ok(lit / a.length < 0.1, 'sparse');
});

test('flash: id constant within a strike, distinct across; >=2 strokes; bolt 0 when far; closer is brighter', () => {
  const a = scan(3, 1);
  const byId = new Map<number, Flash[]>();
  for (const f of a) if (f.id >= 0 && f.level > 0) byId.set(f.id, [...(byId.get(f.id) ?? []), f]);
  assert.ok(byId.size > 5);
  const peaks: { dist: number; peak: number }[] = [];
  for (const [, fs] of byId) {
    assert.ok(fs.every((f) => f.dist === fs[0]!.dist && f.az === fs[0]!.az));
    // a dip then a rise within the first 0.5 s
    const head = fs.slice(0, 50).map((f) => f.level);
    let dip = false,
      rise = false;
    for (let i = 1; i < head.length; i++) {
      if (head[i]! < head[i - 1]! - 1e-9) dip = true;
      else if (dip && head[i]! > head[i - 1]! + 1e-9) rise = true;
    }
    assert.ok(dip && rise, 'second stroke');
    const peak = Math.max(...fs.map((f) => f.level));
    peaks.push({ dist: fs[0]!.dist, peak });
    if (fs[0]!.dist > 5000) assert.ok(fs.every((f) => f.bolt === 0));
  }
  peaks.sort((x, y) => x.dist - y.dist);
  assert.ok(peaks[0]!.peak > peaks[peaks.length - 1]!.peak, 'closer peaks higher');
});

test('flash: glow is one slow pulse per strike (no stroke flicker) and never below level/peak shape', () => {
  const f = makeFlash();
  let id = -2;
  let prev = 0;
  for (let t = 0; t < 7200; t += 0.01) {
    flashAt(t, 3, 1, f);
    assert.ok(f.glow >= 0 && f.glow <= 1);
    if (f.id !== id) {
      id = f.id;
      prev = Infinity;
    }
    if (f.id >= 0) {
      assert.ok(f.glow <= prev + 1e-9, 'monotone decay within a strike');
      prev = f.glow;
    }
  }
});
