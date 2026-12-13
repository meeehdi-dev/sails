import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_BOAT } from './boat/catalog.ts';
import { DEFAULT_SETTINGS, sanitizeSettings } from './settings.ts';

test('junk gives defaults', () => {
  for (const j of [null, undefined, 5, 'x', [], {}]) assert.deepEqual(sanitizeSettings(j), DEFAULT_SETTINGS);
});
test('clamps and ignores bad fields', () => {
  const s = sanitizeSettings({
    quality: 'ultra',
    dprCap: 9,
    volume: { master: -1, ambience: NaN, sfx: 0.3 },
    showHints: 'yes',
    muted: 1,
    invertOrbit: true,
  });
  assert.equal(s.muted, false);
  assert.equal(s.quality, DEFAULT_SETTINGS.quality);
  assert.equal(s.dprCap, 2);
  assert.deepEqual(s.volume, {
    master: 0,
    ambience: DEFAULT_SETTINGS.volume.ambience,
    sfx: 0.3,
    music: DEFAULT_SETTINGS.volume.music,
  });
  assert.equal(s.showHints, true);
  assert.equal(s.invertOrbit, true);
});
test('valid input is kept; defaults are not shared', () => {
  const s = sanitizeSettings({ quality: 'low', dprCap: 1.5, showHints: false, muted: true });
  assert.equal(s.muted, true);
  assert.equal(s.quality, 'low');
  assert.equal(s.dprCap, 1.5);
  assert.equal(s.showHints, false);
  assert.notEqual(s.volume, DEFAULT_SETTINGS.volume);
});
test('old saves without music get the default; music is clamped', () => {
  assert.equal(
    sanitizeSettings({ volume: { master: 0.5, ambience: 0.5, sfx: 0.5 } }).volume.music,
    DEFAULT_SETTINGS.volume.music,
  );
  assert.equal(sanitizeSettings({ volume: { music: 7 } }).volume.music, 1);
});
test('boat: known ids kept, unknown falls back to the default', () => {
  assert.equal(sanitizeSettings({ boat: 'poly-3' }).boat, 'poly-3');
  for (const j of ['nope', 5, null, undefined]) assert.equal(sanitizeSettings({ boat: j }).boat, DEFAULT_BOAT);
});
test('biteAssist: known values kept, unknown falls back to normal', () => {
  assert.equal(sanitizeSettings({ biteAssist: 'auto' }).biteAssist, 'auto');
  assert.equal(sanitizeSettings({ biteAssist: 'long' }).biteAssist, 'long');
  for (const j of ['slow', 3, null, undefined]) assert.equal(sanitizeSettings({ biteAssist: j }).biteAssist, 'normal');
});
test('festival reminder defaults on and keeps a boolean', () => {
  assert.equal(sanitizeSettings({}).festivalReminder, true);
  assert.equal(sanitizeSettings({ festivalReminder: false }).festivalReminder, false);
  assert.equal(sanitizeSettings({ festivalReminder: 'no' }).festivalReminder, true);
});
