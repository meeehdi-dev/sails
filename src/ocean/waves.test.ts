/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WAVE_AMP_SUM, WAVE_COUNT, gerstner, makeWaveSample, solveRest, waveHeight, waveHeightLocal, wavePhase } from './waves.ts';

const s = makeWaveSample();
const g = makeWaveSample();

test('waveHeight equals the displacement y at the solved rest position', () => {
  for (let i = 0; i < 200; i++) {
    const x = Math.sin(i * 12.9) * 300, z = Math.cos(i * 7.3) * 300, t = i * 1.37;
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
  for (const [ox, oz] of [[0, 0], [1e6, -750000], [-4096 * 300, 4096 * 7]] as const) {
    for (let i = 0; i < 100; i++) {
      const t = 1234.5 + i * 0.37, lx = Math.sin(i * 3.1) * 250, lz = Math.cos(i * 1.7) * 250;
      wavePhase(ox, oz, t, phase);
      const local = waveHeightLocal(lx, lz, phase);
      const world = waveHeight(ox + lx, oz + lz, t);
      assert.ok(Math.abs(local - world) < 1e-6, `origin ${ox},${oz}: ${local} vs ${world}`);
    }
  }
});
