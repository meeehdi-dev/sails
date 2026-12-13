import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELAY_MS, createTrack, pushFix, sampleTrack, type Pose } from './interp.ts';

const out: Pose = { x: 0, z: 0, yaw: 0, speed: 0 };

test('interpolates between fixes, 200 ms in the past', () => {
  const tr = createTrack();
  pushFix(tr, 1000, 0, 0, 0, 5, 1050);
  pushFix(tr, 1200, 10, 20, 0, 5, 1250);
  // lag = 50: local time 1050+DELAY+100 renders server time 1100 → halfway
  assert.ok(sampleTrack(tr, 1050 + DELAY_MS + 100, out));
  assert.ok(Math.abs(out.x - 5) < 1e-9 && Math.abs(out.z - 10) < 1e-9);
});

test('yaw takes the short way over ±π', () => {
  const tr = createTrack();
  pushFix(tr, 0, 0, 0, Math.PI - 0.1, 0, 0);
  pushFix(tr, 200, 0, 0, -Math.PI + 0.1, 0, 200);
  sampleTrack(tr, DELAY_MS + 100, out);
  assert.ok(Math.abs(Math.abs(out.yaw) - Math.PI) < 1e-9);
});

test('holds the oldest before the buffer, glides then holds after the newest', () => {
  const tr = createTrack();
  assert.equal(sampleTrack(tr, 0, out), false);
  pushFix(tr, 1000, 0, 0, 0, 4, 1000);
  pushFix(tr, 1200, 0, -0.8, 0, 4, 1200);
  sampleTrack(tr, 1000, out); // render time 800: before everything
  assert.equal(out.z, 0);
  sampleTrack(tr, 1200 + DELAY_MS + 100, out); // 100 ms past the newest: heading -z at 4 m/s
  assert.ok(Math.abs(out.z - -1.2) < 1e-9);
  sampleTrack(tr, 1200 + DELAY_MS + 5000, out); // capped at 300 ms
  assert.ok(Math.abs(out.z - -2) < 1e-9);
});

test('ignores stale and repeated stamps; the ring forgets old fixes', () => {
  const tr = createTrack();
  for (let i = 0; i < 20; i++) pushFix(tr, i * 200, i, 0, 0, 0, i * 200);
  pushFix(tr, 100, 99, 0, 0, 0, 5000);
  assert.equal(tr.n, 8);
  sampleTrack(tr, 19 * 200 - 100 + DELAY_MS, out); // between fix 18 and 19
  assert.ok(Math.abs(out.x - 18.5) < 1e-9);
});
