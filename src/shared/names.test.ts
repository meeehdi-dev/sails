import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateName } from './names.ts';

const ok = (s: unknown): string | null => {
  const r = validateName(s);
  return r.ok ? r.name : null;
};

test('accepts and normalizes', () => {
  assert.equal(ok('  Mehdi  '), 'Mehdi');
  assert.equal(ok('Old   Salt'), 'Old Salt');
  assert.equal(ok("Zoë O'Neil-Smith_1.2"), "Zoë O'Neil-Smith_1.2");
  assert.equal(ok('水手'), '水手');
  assert.equal(ok('Ｓａｉｌ'), 'Sail'); // NFKC folds full-width forms
  assert.equal(ok('Anna'), 'Anna');
});

test('length bounds count characters, not UTF-16 units', () => {
  assert.equal(ok('a'), null);
  assert.equal(ok('ab'), 'ab');
  assert.equal(ok('x'.repeat(0)), null);
  assert.equal(ok('ab'.repeat(10)), 'ab'.repeat(10));
  assert.equal(ok('ab'.repeat(10) + 'c'), null);
  assert.equal(ok('😀😀'), null); // emoji are not allowed anyway
  assert.equal(ok('水'.repeat(2)), '水水');
});

test('rejects disallowed characters, runs and non-strings', () => {
  for (const bad of ['a<b>', 'hi/there', 'tab\u0000x', 'x😀y', 'aaab', 'Sam!!', 42, null, undefined, {}])
    assert.equal(ok(bad), null, JSON.stringify(bad));
  assert.equal(ok('Aaron'), 'Aaron'); // a double letter is fine
});

test('blocklist survives leetspeak, separators and stretching', () => {
  for (const bad of [
    'fuck',
    'FUCK',
    'f.u.c.k',
    'fvck'.replace('v', 'u'),
    'sh1t',
    '5h!t',
    'f u c k',
    'shiiit',
    'big_sh1t',
  ])
    assert.equal(ok(bad), null, bad);
  assert.equal(ok('Classic'), 'Classic');
});

test('invisible fillers and punctuation-only names are rejected', () => {
  for (const bad of ['\u115F\u115F', 'ab\u1160', '\u3164\u3164', '\uFFA0\uFFA0', 'a\u3164', '..', '__', "-'", '. .'])
    assert.equal(ok(bad), null, JSON.stringify(bad));
  assert.equal(ok('a.'), 'a.');
});

test('oversized raw input is rejected before normalization', () => {
  assert.equal(ok('a'.repeat(81)), null);
  assert.equal(ok('ab'.repeat(10) + ' '.repeat(60)), 'ab'.repeat(10)); // within 4x: trimmed, fine
  assert.equal(ok('ab' + ' '.repeat(100)), null);
});

test('homoglyphs: mixed scripts and foreign digits', () => {
  assert.equal(ok('Рaul'), null); // Cyrillic Р + Latin
  assert.equal(ok('Αlex'), null); // Greek Α + Latin
  assert.equal(ok('Павел'), 'Павел'); // pure Cyrillic is fine
  assert.equal(ok('Ωmega'), null);
  assert.equal(ok('sh\u0661t'), null); // Arabic-Indic one acts as leet i
  assert.equal(ok('\u0661\u0662\u0663'), '\u0661\u0662\u0663'); // digits alone are fine
});

test('innocent names that contain a blocked word stay valid', () => {
  for (const good of ['Niger', 'Nigerian', 'Nazir', 'Shitake', 'Shiitake', 'Therapist', 'Scunthorpe'])
    assert.equal(ok(good), good);
  assert.equal(ok('nigger'), null);
  assert.equal(ok('Nazi'), null);
});
