/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CALM_MAX,
  farFlat,
  CALM_MIN,
  CALM_RANGE,
  WAVE_AMP_SUM,
  WAVE_COUNT,
  calmAt,
  calmCount,
  depthBelow,
  gerstner,
  setCalmSources,
  setWaveHeading,
  WA,
  makeWaveSample,
  solveRest,
  waveHeight,
  waveHeightLocal,
  wavePhase,
} from './waves.ts';

const s = makeWaveSample();
const g = makeWaveSample();

test('waveHeight equals the displacement y at the solved rest position', () => {
  for (let i = 0; i < 200; i++) {
    const x = Math.sin(i * 12.9) * 300,
      z = Math.cos(i * 7.3) * 300,
      t = i * 1.37;
    solveRest(x, z, t, s);
    assert.ok(Math.abs(x - (s.bx + s.dx)) < 1e-3, `x residual ${x - (s.bx + s.dx)}`);
    assert.ok(Math.abs(z - (s.bz + s.dz)) < 1e-3, `z residual ${z - (s.bz + s.dz)}`);
    gerstner(s.bx, s.bz, t, g);
    assert.equal(waveHeight(x, z, t), g.dy);
  }
});

test('waveHeight is bounded by the sum of amplitudes', () => {
  for (let i = 0; i < 500; i++) {
    const h = waveHeight(i * 3.1 - 700, i * -1.7 + 400, i * 0.9);
    assert.ok(Math.abs(h) <= WAVE_AMP_SUM + 1e-9);
  }
});

test('height via world coordinates equals local coordinates + origin phase (large origins)', () => {
  const phase = new Float64Array(WAVE_COUNT);
  for (const [ox, oz] of [
    [0, 0],
    [1e6, -750000],
    [-4096 * 300, 4096 * 7],
  ] as const) {
    for (let i = 0; i < 100; i++) {
      const t = 1234.5 + i * 0.37,
        lx = Math.sin(i * 3.1) * 250,
        lz = Math.cos(i * 1.7) * 250;
      wavePhase(ox, oz, t, phase);
      const local = waveHeightLocal(lx, lz, phase);
      const world = waveHeight(ox + lx, oz + lz, t);
      assert.ok(Math.abs(local - world) < 1e-6, `origin ${ox},${oz}: ${local} vs ${world}`);
    }
  }
});

// ---- calm field ----
const R = 34.5;
const src = (cx: number, cz: number): { x: number; z: number; r: number }[] => [{ x: cx, z: cz, r: R / 2.3 }];

test('calm: 0.12 at the waterline, 1 far away, monotonic in distance', () => {
  setCalmSources(src(100, 50), 100, 50, 0, 0);
  assert.ok(Math.abs(calmAt(100 + R, 50) - CALM_MIN) < 1e-9);
  assert.equal(calmAt(100 + R + CALM_RANGE, 50), 1);
  let prev = 0;
  for (let d = 0; d <= 200; d += 5) {
    const c = calmAt(100 + R + d, 50);
    assert.ok(c >= prev);
    prev = c;
  }
  setCalmSources([], 0, 0, 0, 0);
});

test('calm: waves near an island are much smaller than far away; no NaN without sources', () => {
  const peak = (x: number, z: number): number => {
    let m = 0;
    for (let t = 0; t < 60; t += 0.5) m = Math.max(m, Math.abs(waveHeight(x, z, t)));
    return m;
  };
  setCalmSources([], 0, 0, 0, 0);
  assert.ok(Number.isFinite(waveHeight(5, 5, 3)));
  const open = peak(500, 0);
  setCalmSources(src(0, 0), 0, 0, 0, 0);
  assert.ok(peak(R + 10, 0) < open * 0.3, `${peak(R + 10, 0)} vs ${open}`);
  assert.ok(peak(R + 300, 0) > open * 0.9);
  setCalmSources([], 0, 0, 0, 0);
});

test('calm: keeps the nearest CALM_MAX within range; local == world with shifted sources', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, z: 0, r: 5 }));
  setCalmSources(many, 0, 0, 0, 0);
  assert.equal(calmCount(), CALM_MAX);
  assert.ok(Math.abs(calmAt(0, 0) - calmAt(0, 0, true)) < 1e-9);
  const phase = new Float64Array(WAVE_COUNT);
  for (const [ox, oz] of [
    [0, 0],
    [1e6, -750000],
    [-4096 * 300, 4096 * 7],
  ] as const) {
    setCalmSources(src(ox + 60, oz - 40), ox, oz, ox, oz);
    for (let i = 0; i < 100; i++) {
      const t = 99.5 + i * 0.37,
        lx = Math.sin(i * 3.1) * 150,
        lz = Math.cos(i * 1.7) * 150;
      wavePhase(ox, oz, t, phase);
      assert.ok(Math.abs(waveHeightLocal(lx, lz, phase) - waveHeight(ox + lx, oz + lz, t)) < 1e-4);
    }
  }
  setCalmSources([], 0, 0, 0, 0);
});

test('setWaveHeading rotates the dominant swell onto the heading, keeping relative angles', () => {
  const rel = (i: number) => Math.atan2(WA[i * 4 + 1]!, WA[i * 4]!) - Math.atan2(WA[1]!, WA[0]!);
  const r0 = [1, 2, 3].map(rel);
  for (const h of [0, 2.5, -1.2, 5.9]) {
    setWaveHeading(h);
    assert.ok(Math.abs(Math.cos(Math.atan2(WA[1]!, WA[0]!) - h) - 1) < 1e-6);
    [1, 2, 3].forEach((i, j) => assert.ok(Math.abs(Math.cos(rel(i) - r0[j]!) - 1) < 1e-6));
    assert.ok(Math.abs(waveHeight(10, 20, 3)) <= WAVE_AMP_SUM);
  }
  setWaveHeading(0.35);
});

test('depthBelow is positive under the surface, negative above', () => {
  const h = waveHeight(3, 4, 1.5);
  assert.ok(Math.abs(depthBelow(3, h - 1, 4, 1.5) - 1) < 1e-9);
  assert.ok(Math.abs(depthBelow(3, h + 1, 4, 1.5) + 1) < 1e-9);
});

test('farFlat: smoothstep(90,190) fade, 1 inside 90 m, 0 from 190 m', () => {
  assert.equal(farFlat(90, 0, 0, 0), 1);
  assert.equal(farFlat(0, 190, 0, 0), 0);
  assert.ok(Math.abs(farFlat(140, 0, 0, 0) - 0.5) < 1e-12);
  assert.ok(Math.abs(farFlat(100, 0, 0, 0) - 0.972) < 1e-12);
  assert.ok(Math.abs(farFlat(0, 175, 0, 0) - 0.06075) < 1e-9);
});
