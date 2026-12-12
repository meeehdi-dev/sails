import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEATHER_STATES } from '../sky/weather.ts';
import { catchSentence, hourPhrase, placeOf, skyPhrase } from './text.ts';

test('places', () => {
  assert.equal(placeOf('city', 'Aoba'), 'near Aoba');
  assert.equal(placeOf('city', ''), 'off a quiet island');
  assert.equal(placeOf('island', 'x'), 'off a quiet island');
  assert.equal(placeOf('open', ''), 'on the open sea');
  assert.equal(placeOf('mist', ''), 'on the open sea');
});
test('every hour and weather has words', () => {
  for (let h = -1; h <= 25; h += 0.25) assert.ok(hourPhrase(h).length > 0, String(h));
  for (const w of WEATHER_STATES) assert.ok(skyPhrase(w));
  assert.equal(hourPhrase(18), 'at dusk');
  assert.equal(hourPhrase(23.9), 'by night');
  assert.equal(catchSentence('on the open sea', 18, 'clear'), 'Caught on the open sea at dusk, under a clear sky.');
});
