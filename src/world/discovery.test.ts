import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDiscovery, ENTER_DIST, REARM_DIST } from './discovery.ts';
import type { NearestCity } from './query.ts';

const c = (id: string, dist: number): NearestCity =>
  ({ id, name: id.toUpperCase(), theme: 'celtic', dist, x: 0, z: 0, radius: 50 }) as NearestCity;

test('enters inside the enter distance, once', () => {
  const d = createDiscovery();
  assert.equal(d.update(c('a', ENTER_DIST + 1)), null);
  const e = d.update(c('a', ENTER_DIST));
  assert.equal(e?.kind, 'discovered');
  assert.equal(e?.name, 'A');
  assert.equal(d.update(c('a', 10)), null);
});

test('hysteresis: stays locked between enter and re-arm distance', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  assert.equal(d.update(c('a', REARM_DIST)), null);
  assert.equal(d.update(c('a', 100)), null);
});

test('re-arms beyond the re-arm distance (or no city); then approach', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  assert.equal(d.update(c('a', REARM_DIST + 1))?.kind, 'left');
  assert.equal(d.update(c('a', 100))?.kind, 'approach');
  assert.equal(d.update(null)?.kind, 'left');
  assert.equal(d.update(c('a', 100))?.kind, 'approach');
});

test('another nearest city fires on its own', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  assert.equal(d.update(c('b', 100))?.kind, 'discovered');
});

test('reset switches the known set and re-arms', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  d.reset(['b']);
  assert.equal(d.update(c('a', 100))?.kind, 'discovered');
  d.reset(['a']);
  assert.equal(d.update(c('a', 100))?.kind, 'approach');
});

test('left: never before an enter; once past re-arm distance or on null', () => {
  const d = createDiscovery();
  assert.equal(d.update(null), null);
  assert.equal(d.update(c('a', REARM_DIST + 1)), null);
  d.update(c('a', 100));
  assert.equal(d.update(c('a', REARM_DIST)), null);
});

test('left fires once, and not between enter and re-arm distance', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  assert.equal(d.update(c('a', 200)), null);
  assert.equal(d.update(c('a', REARM_DIST)), null);
  assert.equal(d.update(c('a', REARM_DIST + 1))?.kind, 'left');
  assert.equal(d.update(c('a', REARM_DIST + 1)), null);
  d.update(c('a', 100));
  assert.equal(d.update(null)?.kind, 'left');
  assert.equal(d.update(null), null);
});

test('city to city gives no left; reset clears', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  assert.equal(d.update(c('b', 100))?.kind, 'discovered');
  d.reset([]);
  assert.equal(d.update(null), null);
});

test('left event names the city that was left', () => {
  const d = createDiscovery();
  d.update(c('a', 100));
  const e = d.update(null);
  assert.equal(e?.kind, 'left');
  assert.equal(e?.id, 'a');
  assert.equal(e?.name, 'A');
});
