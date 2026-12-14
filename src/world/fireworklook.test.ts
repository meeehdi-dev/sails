/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_SHELLS, burstPick, newShell } from '../audio/fireworkmix.ts';
import { CRACKLE_S, LOOK_FLOATS, LOOK_LIFE, SHAPE_COUNT, burstLook, newLook, packLook } from './fireworklook.ts';

const key = (i: number): number => Math.imul(i + 1, 2654435761) >>> 0;

test('look: deterministic per burst key', () => {
  const a = newLook(),
    b = newLook();
  for (let i = 0; i < 300; i++) assert.deepEqual(burstLook(key(i), a), burstLook(key(i), b));
});

test('look: every shape occurs, with variation in colour, size and burn', () => {
  const seen = new Set<number>(),
    l = newLook(),
    sizes = new Set<number>(),
    cols = new Set<number>();
  for (let i = 0; i < 3000; i++) {
    burstLook(key(i), l);
    seen.add(l.shape);
    sizes.add(Math.round(l.size * 20));
    cols.add(l.r1 * 100 + l.g1 * 10 + l.b1);
    assert.ok(l.burn > 1 && l.speed > 20 && l.stars > 0);
  }
  assert.equal(seen.size, SHAPE_COUNT);
  assert.ok(sizes.size > 5 && cols.size >= 5);
});

test('look: shells, offsets and crackle timing are the audio pick', () => {
  const l = newLook(),
    sh = Array.from({ length: MAX_SHELLS }, newShell),
    out = new Float32Array(LOOK_FLOATS);
  let crackles = 0;
  for (let i = 0; i < 1000; i++) {
    const p = burstPick(key(i), sh);
    burstLook(key(i), l);
    assert.equal(l.n, p.n);
    assert.equal(l.crackle, p.crackle);
    assert.equal(l.crackleAt, p.crackleAt);
    assert.deepEqual(l.shells.slice(0, p.n), sh.slice(0, p.n));
    packLook(l, out, 0);
    assert.equal(out[16], p.n); // shells
    assert.equal(out[17], Math.fround(p.crackle ? p.crackleAt : -1)); // crackle bursts carry their tail time, others -1
    for (let s = 0; s < p.n; s++) assert.equal(out[24 + s], Math.fround(sh[s]!.dt));
    if (p.crackle) crackles++;
  }
  assert.ok(crackles > 200);
});

test('look: the longest look ends within LOOK_LIFE', () => {
  const l = newLook();
  for (let i = 0; i < 5000; i++) {
    burstLook(key(i), l);
    const stars = l.shells[l.n - 1]!.dt + l.burn + l.trail; // last break + burn + trail lag
    assert.ok(stars <= LOOK_LIFE, `stars end ${stars}`);
    if (l.crackle) assert.ok(l.crackleAt + CRACKLE_S <= LOOK_LIFE, `crackle ends ${l.crackleAt + CRACKLE_S}`);
  }
});
