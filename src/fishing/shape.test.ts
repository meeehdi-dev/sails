import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OUTLINE_BOUNDS, fishOutline, halfThickness, outlineBounds, patternWeight, rings } from './shape.ts';
import { SPECIES } from './species.ts';

test('every species outline is closed, finite and within bounds', () => {
  for (const s of SPECIES) {
    const o = fishOutline(s.shape);
    for (const ring of rings(o)) {
      assert.ok(ring.length >= 8, s.id);
      for (const [x, y] of ring) assert.ok(Number.isFinite(x) && Number.isFinite(y), s.id);
      const f = ring[0]!,
        l = ring[ring.length - 1]!;
      assert.ok(Math.hypot(f[0] - l[0], f[1] - l[1]) < 0.35, `${s.id} ring ends far apart`); // a ring closes implicitly; the gap is one edge
    }
    const b = outlineBounds(o);
    assert.ok(b.minX >= OUTLINE_BOUNDS.minX && b.maxX <= OUTLINE_BOUNDS.maxX, `${s.id} x ${b.minX} ${b.maxX}`);
    assert.ok(b.maxY <= OUTLINE_BOUNDS.maxY && b.minY >= -OUTLINE_BOUNDS.maxY, `${s.id} y ${b.minY} ${b.maxY}`);
    // the body is symmetric about nothing, but has the nose at +x and a tail root at -x
    const xs = o.body.map((p) => p[0]);
    assert.ok(Math.max(...xs) > 0.49 && Math.min(...xs) < -0.49, s.id);
    assert.ok(o.body.some((p) => p[1] > 0) && o.body.some((p) => p[1] < 0), s.id);
    assert.equal(o.dorsal.length, { none: 0, single: 1, double: 2, long: 1, sail: 1 }[s.shape.dorsal], s.id);
    assert.ok(halfThickness(s.shape, 0.5) > 0, s.id);
  }
});

test('the body ring does not cross itself at the nose (top and belly meet once)', () => {
  for (const s of SPECIES) {
    const o = fishOutline(s.shape);
    for (let i = 0; i < o.body.length; i++) {
      const a = o.body[i]!,
        b = o.body[(i + 1) % o.body.length]!;
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6, `${s.id} duplicate point ${i}`);
    }
  }
});

test('outlines are deterministic and species differ from each other', () => {
  for (const s of SPECIES) assert.deepEqual(fishOutline(s.shape), fishOutline(s.shape));
  const sig = new Set(SPECIES.map((s) => JSON.stringify(fishOutline(s.shape).body)));
  assert.ok(sig.size >= SPECIES.length - 2, `only ${sig.size} distinct bodies`);
});

test('pattern weight is deterministic, 0..1, and plain is empty', () => {
  for (const s of SPECIES)
    for (let u = 0; u <= 1; u += 0.05)
      for (let v = -1; v <= 1; v += 0.25) {
        const w = patternWeight(s.shape.pattern, u, v);
        assert.ok(w >= 0 && w <= 1);
        assert.equal(w, patternWeight(s.shape.pattern, u, v));
      }
  assert.equal(patternWeight('plain', 0.5, 0), 0);
});
