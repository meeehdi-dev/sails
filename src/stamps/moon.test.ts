import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonName, moonPath } from './moon.ts';

test('names wrap around the cycle', () => {
  assert.equal(moonName(0), 'new moon');
  assert.equal(moonName(0.5), 'full moon');
  assert.equal(moonName(0.99), 'new moon');
  assert.equal(moonName(0.25), 'first quarter');
});

test('glyph: none when new, lit on the right when waxing and the left when waning', () => {
  assert.equal(moonPath(0, 0, 0, 5), '');
  assert.match(moonPath(0.25, 0, 0, 5), /^M0\.00 -5\.00A5\.00 5\.00 0 0 1 0\.00 5\.00A0\.00 5\.00 0 0 0/);
  assert.match(moonPath(0.75, 0, 0, 5), /A5\.00 5\.00 0 0 0 0\.00 5\.00A0\.00 5\.00 0 0 0/);
  assert.match(moonPath(0.5, 0, 0, 5), /A5\.00 5\.00 0 0 0 0\.00 5\.00A5\.00 5\.00 0 0 0/); // full: a whole disc
});
