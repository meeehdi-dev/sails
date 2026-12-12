import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stepSchool, type SchoolFish, type TankBox } from './school.ts';

const box: TankBox = { hx: 0.4, hy: 0.15, hz: 0.1 };
const make = (n: number): SchoolFish[] =>
  Array.from({ length: n }, (_, i) => ({
    x: (i % 5) * 0.1 - 0.2,
    y: 0,
    z: 0,
    vx: 0.05,
    vy: 0,
    vz: 0,
    spd: 0.1 + (i % 3) * 0.02,
    ph: i * 1.7,
    len: 0.1,
  }));

test('a school stays inside the tank, keeps moving and never produces NaN', () => {
  const f = make(30);
  for (let i = 0; i < 60 * 120; i++) stepSchool(f, 1 / 60, i / 60, box);
  for (const a of f) {
    assert.ok(Math.abs(a.x) + a.len / 2 <= box.hx + 1e-9 && Math.abs(a.y) <= box.hy && Math.abs(a.z) <= box.hz);
    assert.ok(Number.isFinite(a.vx + a.vy + a.vz));
    assert.ok(Math.hypot(a.vx, a.vy, a.vz) > 0.03);
  }
});

test('an empty school and a lone motionless fish are fine', () => {
  stepSchool([], 0.016, 0, box);
  const f: SchoolFish[] = [{ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spd: 0.1, ph: 1, len: 0.1 }];
  stepSchool(f, 0.016, 0, box);
  assert.ok(Math.hypot(f[0]!.vx, f[0]!.vz) > 0.03);
});
