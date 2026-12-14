/// <reference types="node" />
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { CAIRN_R, createStack, growStack, type Stack } from './stack.ts';

const solved = (id: string, n: number): Stack => {
  const s = createStack(id);
  growStack(s, n);
  return s;
};
/** Half thickness of stone j at (x, z) (0 when it is not under that point). */
const halfAt = (s: Stack, j: number, x: number, z: number): number => {
  const dx = x - s.x[j]!,
    dz = z - s.z[j]!,
    c = Math.cos(s.yaw[j]!),
    sn = Math.sin(s.yaw[j]!),
    u = (dx * c + dz * sn) / s.hx[j]!,
    v = (dz * c - dx * sn) / s.hz[j]!,
    q = u * u + v * v;
  return q < 1 ? s.hy[j]! * Math.sqrt(1 - q) : 0;
};

test('deterministic by (id, index); different ids differ; growing never moves a placed stone', () => {
  const a = solved('0,0,0', 300),
    b = createStack('0,0,0');
  for (let n = 1; n <= 300; n += 7) growStack(b, n);
  growStack(b, 300);
  assert.deepEqual(a.x.subarray(0, 300), b.x.subarray(0, 300));
  assert.deepEqual(a.y.subarray(0, 300), b.y.subarray(0, 300));
  const small = solved('0,0,0', 50);
  assert.deepEqual(small.z.subarray(0, 50), a.z.subarray(0, 50));
  assert.notDeepEqual(solved('9,9,9', 50).hx.subarray(0, 50), small.hx.subarray(0, 50));
});

test('sizes and shapes vary and stay in a sane range', () => {
  const s = solved('v', 400),
    shapes = new Set(s.shape.subarray(0, 400));
  assert.equal(shapes.size, 3);
  for (let i = 0; i < 400; i++) {
    assert.ok(s.hx[i]! > 0.1 && s.hx[i]! < 0.5 && s.hy[i]! > 0.05 && s.hy[i]! < 0.25 && s.hz[i]! > 0.1);
    assert.ok(Number.isFinite(s.x[i]! + s.y[i]! + s.z[i]!));
  }
  assert.ok(s.hx[0]! > s.hx[399]!, 'the founding stone is the broad one');
});

test('one stone sits on the ground; the next rests on it', () => {
  const s = solved('t', 2);
  assert.ok(Math.abs(s.y[0]! - s.hy[0]!) < 0.03);
  assert.ok(s.y[1]! > s.hy[1]! * 1.5 || Math.hypot(s.x[1]! - s.x[0]!, s.z[1]! - s.z[0]!) > 0.1);
});

test('never interpenetrating, never floating (400 stones)', () => {
  const n = 400,
    s = solved('rest', n);
  for (let i = 0; i < n; i++) {
    let gap = s.y[i]! - s.hy[i]!; // the lowest underside above whatever carries it (the ground at first)
    for (let t = 0; t < 81; t++) {
      const a = ((t % 9) - 4) / 4.5,
        b = (Math.floor(t / 9) - 4) / 4.5;
      if (a * a + b * b >= 1) continue;
      const c = Math.cos(s.yaw[i]!),
        sn = Math.sin(s.yaw[i]!),
        px = s.x[i]! + a * s.hx[i]! * c - b * s.hz[i]! * sn,
        pz = s.z[i]! + a * s.hx[i]! * sn + b * s.hz[i]! * c,
        h = s.hy[i]! * Math.sqrt(1 - a * a - b * b);
      for (let j = 0; j < i; j++) {
        const hj = halfAt(s, j, px, pz);
        if (hj === 0) continue;
        // columns overlap in plan: the two vertical spans must not intersect
        const overlap = Math.min(s.y[i]! + h, s.y[j]! + hj) - Math.max(s.y[i]! - h, s.y[j]! - hj);
        assert.ok(overlap < 0.08, `stone ${i} intersects ${j} by ${overlap}`);
        const g = s.y[i]! - h - (s.y[j]! + hj);
        if (g > -0.06) gap = Math.min(gap, g); // below it (or level, at a rim)
      }
    }
    assert.ok(gap < 0.1, `stone ${i} floats ${gap}`);
  }
});

test('a tall stack widens and tapers: wide base, bounded flank slope', () => {
  const s = solved('tall', 2000);
  assert.ok(s.radius > 1.8 && s.radius <= CAIRN_R, `${s.radius}`);
  assert.ok(s.height > 4, `${s.height} ${s.radius}`);
  assert.ok(solved('tall', 5000).radius <= CAIRN_R, 'huge piles grow taller, not wider');
  assert.ok(s.profile[0]! >= s.profile[8]!, 'higher at the axis than at 4 m');
});

test('scales linearly: 500 and 5000 stones', () => {
  const t0 = performance.now(),
    a = solved('perf', 500),
    t1 = performance.now(),
    b = solved('perf', 5000),
    t2 = performance.now();
  assert.equal(a.n, 500);
  assert.equal(b.n, 5000);
  assert.ok(Number.isFinite(b.height) && b.height > a.height);
  assert.ok(t2 - t1 < 1500, `5000 stones took ${t2 - t1} ms`);
  assert.ok(t2 - t1 < (t1 - t0) * 40 + 50, 'not super-linear');
});

test('golden: the first 200 stones are bit-identical on every engine (no sin/cos/pow in the solver)', () => {
  const s = solved('golden', 200),
    h = createHash('sha256');
  for (const a of [s.x, s.y, s.z, s.hx, s.hy, s.hz, s.yaw]) h.update(new Uint8Array(a.buffer, 0, 200 * 4));
  assert.equal(h.digest('hex').slice(0, 16), 'eb8621b19b85d860');
});

test('the newest stone lands on top of the pile (within a stone of the highest point), mostly the very top', () => {
  for (const id of ['1,2,0', '5,5,1', 'a']) {
    const s = createStack(id);
    let near = 0,
      total = 0;
    for (let n = 2; n <= 400; n++) {
      growStack(s, n);
      const i = n - 1;
      total++;
      if (s.height - (s.y[i]! + s.hy[i]!) < 0.45) near++;
    }
    assert.ok(near / total > 0.8, `${id}: ${near}/${total} stones landed near the top`);
  }
});
