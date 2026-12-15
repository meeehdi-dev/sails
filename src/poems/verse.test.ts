/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { THEME_IDS } from '../world/themes.ts';
import { STEP_TYPES, poemOf, type Poem } from './poem.ts';
import { closerOf, hintOf, openerOf, verseOf } from './verse.ts';
import { VERSES } from './verses.ts';

const poems: Poem[] = [];
for (let seed = 1; seed <= 60; seed++)
  for (let cz = -6; cz < 6; cz++)
    for (let cx = -6; cx < 6; cx++)
      for (const i of islandsInCell(cx, cz, seed)) {
        const f = i.city ? poemOf(i.id, seed, null) : null;
        if (f) poems.push(f);
      }

test('every theme has opener, closer and 2 skeletons per step type', () => {
  for (const t of THEME_IDS) assert.equal(VERSES[t].length, 2 + STEP_TYPES.length * 2, t);
});

test('all lines fill with no leftover slots, and are deterministic', () => {
  assert.ok(poems.length > 50);
  const types = new Set<string>();
  for (const f of poems) {
    const lines = [openerOf(f), closerOf(f)];
    f.steps.forEach((s, i) => {
      types.add(s.type);
      lines.push(verseOf(f, i), hintOf(f, i));
      assert.equal(verseOf(f, i), verseOf(f, i));
    });
    for (const l of lines) assert.ok(l.length > 5 && !/[{}]/.test(l) && !l.includes('  '), `${f.cityId}: ${l}`);
  }
  assert.equal(types.size, STEP_TYPES.length, 'sweep covered every step type');
});

test('every skeleton of every theme fills for its step type', () => {
  const seen = new Set<string>();
  for (const f of poems)
    f.steps.forEach((s, i) => {
      const line = verseOf(f, i);
      seen.add(`${f.city.theme}/${s.type}/${line}`);
    });
  for (const t of THEME_IDS)
    for (const ty of STEP_TYPES)
      assert.ok(
        [...seen].some((k) => k.startsWith(`${t}/${ty}/`)),
        `${t}/${ty}`,
      );
});
