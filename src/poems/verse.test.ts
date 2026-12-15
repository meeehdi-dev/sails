/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { THEME_IDS } from '../world/themes.ts';
import { STEP_TYPES, poemOf, type Poem } from './poem.ts';
import { anchorOf, closerOf, finaleOf, hintOf, openerOf, pointOf, spanOf, verseOf } from './verse.ts';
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
    for (const l of [...lines, finaleOf(f)])
      assert.ok(l.length > 5 && !/[{}]/.test(l) && !/metres|\d/.test(l) && !l.includes('  '), `${f.cityId}: ${l}`);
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

test('pointOf: 8 points, north is -Z, boundaries', () => {
  assert.equal(pointOf(0, -1), 'north');
  assert.equal(pointOf(1, -1), "nor'east");
  assert.equal(pointOf(1, 0), 'east');
  assert.equal(pointOf(1, 1), "sou'east");
  assert.equal(pointOf(0, 1), 'south');
  assert.equal(pointOf(-1, 1), "sou'west");
  assert.equal(pointOf(-1, 0), 'west');
  assert.equal(pointOf(-1, -1), "nor'west");
  assert.equal(pointOf(-0.01, -1), 'north');
  assert.equal(pointOf(-0.4, -1), 'north'); // just under 22.5 degrees
  assert.equal(pointOf(-0.45, -1), "nor'west");
});

test('spanOf: half cables, min a cable, switch to miles', () => {
  assert.equal(spanOf(10), 'a cable');
  assert.equal(spanOf(185.2), 'a cable');
  assert.equal(spanOf(278), 'a cable and a half');
  assert.equal(spanOf(555.6), 'three cables');
  assert.equal(spanOf(833), 'four and a half cables');
  assert.equal(spanOf(0.97 * 1852), 'nine and a half cables');
  assert.equal(spanOf(0.98 * 1852), 'a mile');
  assert.equal(spanOf(1852 * 1.5), 'a mile and a half');
  assert.equal(spanOf(1852 * 2), 'two miles');
});

test('anchorOf: city, island verse, carry destination, bearing', () => {
  const seen = new Set<string>();
  for (const f of poems)
    f.steps.forEach((_, i) => {
      const a = anchorOf(f, i);
      seen.add(i === 0 ? 'city' : f.steps[i - 1]!.type);
      if (i === 0) return assert.equal(a, f.city.name);
      const p = f.steps[i - 1]!;
      if (p.island) assert.ok(a.startsWith('the '), a);
      else if (p.dest) assert.equal(a, p.dest.name);
      else assert.equal(a, 'your last mark');
    });
  assert.ok(seen.has('bearing') && seen.has('carry') && seen.has('reach'));
});

test('relative sentence on non-bearing steps only', () => {
  for (const f of poems)
    f.steps.forEach((s, i) => {
      assert.equal(/It lies /.test(verseOf(f, i)), s.type !== 'bearing');
      assert.equal(/It lies /.test(hintOf(f, i)), s.type !== 'bearing');
    });
});
