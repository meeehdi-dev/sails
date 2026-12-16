import test from 'node:test';
import assert from 'node:assert/strict';
import {
  headingAngle,
  latLong,
  lerpView,
  scaleStep,
  toScreen,
  MILE,
  toWorld,
  zoomAt,
  type MapView,
} from './mapview.ts';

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

test('latLong: origin, 1852 m = 1′, north is -z', () => {
  assert.equal(latLong(0, 0), '40°00.0′ N  20°00.0′ W');
  assert.equal(latLong(1852, 0), '40°00.0′ N  19°59.0′ W');
  assert.equal(latLong(0, -1852), '40°01.0′ N  20°00.0′ W');
  assert.equal(latLong(0, 1852), '39°59.0′ N  20°00.0′ W');
});

test('latLong: rounds to tenths first so minutes carry instead of showing 60.0′', () => {
  assert.equal(latLong(0, -1852 * 59.99), '41°00.0′ N  20°00.0′ W');
  assert.equal(latLong(1852 * 59.96, 0), '40°00.0′ N  19°00.0′ W');
});

test('latLong: hemisphere flips across 0°', () => {
  assert.equal(latLong(0, 40 * 60 * 1852 + 1852 * 0.5), '0°00.5′ S  20°00.0′ W');
  assert.equal(latLong(20 * 60 * 1852 + 1852 * 1.5, 0), '40°00.0′ N  0°01.5′ E');
});

test('scaleStep picks the largest nautical step that fits', () => {
  assert.equal(scaleStep(0.02, 180).label, '2 miles'); // 1852*.02=37, 5mi=185 > 180
  assert.equal(scaleStep(0.8, 180).label, '1 cable'); // 5 cables = 740px, 1 cable = 148px
  assert.equal(scaleStep(5, 180).label, '1 cable'); // nothing fits: smallest
  assert.equal(scaleStep(0.09, 180).ticks, 10); // 1 mile = 167px
  assert.equal(scaleStep(0.09, 180).label, '1 mile');
});

test('scaleStep upper steps and the <= boundary', () => {
  assert.equal(scaleStep(180 / (5 * MILE), 180).label, '5 miles');
  assert.equal(scaleStep(180 / (5 * MILE) + 1e-6, 180).label, '2 miles');
  assert.equal(scaleStep(0.0019, 180).label, '50 miles'); // 176 px
  assert.equal(scaleStep(0.0019, 180).ticks, 5);
  assert.equal(scaleStep(0.004, 180).label, '20 miles'); // 148 px; 50 miles = 370 px
});
