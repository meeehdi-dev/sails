import test from 'node:test';
import assert from 'node:assert/strict';
import { headingAngle, lerpView, toScreen, toWorld, zoomAt, type MapView } from './mapview.ts';

const mk = (): MapView => ({ cx: 400, cy: 300, wx: 50, wz: -20, scale: 2 });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('view center world point maps to screen center; z is down', () => {
  const o = { x: 0, y: 0 };
  toScreen(mk(), 50, -20, o);
  assert.deepEqual(o, { x: 400, y: 300 });
  toScreen(mk(), 60, -30, o);
  assert.deepEqual(o, { x: 420, y: 280 }); // -z is up
});

test('headingAngle matches real forward (-sin yaw, -cos yaw)', () => {
  for (const yaw of [0, Math.PI / 2, Math.PI, 1.234]) {
    const a = headingAngle(yaw);
    // marker points up (0,-1); canvas rotation by a (clockwise) gives (sin a, -cos a)
    near(Math.sin(a), -Math.sin(yaw));
    near(-Math.cos(a), -Math.cos(yaw));
  }
  near(headingAngle(0), 0);
  assert.ok(headingAngle(Math.PI / 2) < 0); // port turn -> points left
});

test('lerpView endpoints', () => {
  const a = mk();
  const b = { cx: 0, cy: 0, wx: 0, wz: 0, scale: 10 };
  const o = mk();
  assert.deepEqual(lerpView(a, b, 0, o), a);
  assert.deepEqual(lerpView(a, b, 1, o), b);
  assert.equal(lerpView(a, b, 0.5, o).scale, 6);
});

test('zoomAt keeps cursor world point fixed and clamps', () => {
  const v = mk();
  const before = toWorld(v, 123, 456, { x: 0, y: 0 });
  zoomAt(v, 123, 456, 1.5, 0.1, 100);
  near(v.scale, 3);
  const after = toWorld(v, 123, 456, { x: 0, y: 0 });
  near(after.x, before.x);
  near(after.y, before.y);
  zoomAt(v, 123, 456, 1000, 0.1, 5);
  assert.equal(v.scale, 5);
  zoomAt(v, 123, 456, 1e-6, 0.1, 5);
  assert.equal(v.scale, 0.1);
});
