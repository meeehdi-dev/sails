/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { THEME_IDS } from '../world/themes.ts';
import { latLong } from '../ui/mapview.ts';
import { STEP_TYPES, poemOf, type CityRef, type Poem } from './poem.ts';
import { anchorOf, closerOf, finaleOf, openerOf, pointOf, spanOf, verseOf } from './verse.ts';
import { VERSES } from './verses.ts';

const strip = (l: string): string =>
  l.replace(/\d+°\d{2}\.\d′ [NS], \d+°\d{2}\.\d′ [EW]/g, '').replace(/\b\d{3}°/g, '');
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
      lines.push(verseOf(f, i));
      assert.equal(verseOf(f, i), verseOf(f, i));
    });
    for (const l of [...lines, finaleOf(f)])
      assert.ok(l.length > 5 && !/[{}]/.test(l) && !l.includes('  '), `${f.cityId}: ${l}`);
    for (const l of [...lines, finaleOf(f)]) assert.ok(!/metres|\d/.test(strip(l)), `${f.cityId}: ${l}`);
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
  assert.equal(pointOf(1, -1), 'northeast');
  assert.equal(pointOf(1, 0), 'east');
  assert.equal(pointOf(1, 1), 'southeast');
  assert.equal(pointOf(0, 1), 'south');
  assert.equal(pointOf(-1, 1), 'southwest');
  assert.equal(pointOf(-1, 0), 'west');
  assert.equal(pointOf(-1, -1), 'northwest');
  assert.equal(pointOf(-0.01, -1), 'north');
  assert.equal(pointOf(-0.4, -1), 'north'); // just under 22.5 degrees
  assert.equal(pointOf(-0.45, -1), 'northwest');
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

const WAYS = {
  W: ['toward the setting sun', 'toward the sunset', 'with the sunrise behind you', 'on a heading of 270°'],
  E: ['toward the rising sun', 'toward the sunrise', 'with the sunset behind you', 'on a heading of 090°'],
  N: ['toward the pole star', 'toward the north star', 'toward the star of the north', 'on a heading of 000°'],
} as const;
const DIR_V = { W: [-1, 0], E: [1, 0], N: [0, -1] } as const; // mirrors poem.ts
const ALL = [
  /It lies .* of /,
  /, sail \w+ for /,
  /away from the \w+\.$/,
  /turn your back to the/,
  /From that place, /,
  /, steer \d{3}° for /,
  /turn until your compass shows \d{3}°, and sail/,
  /You will find the place at /,
  /^It lies .* of NEAR\.$/, // 8: clue A (checked against the near city)
  /^From the harbour nearest to /, // 9: clue B
  /^It lies .* of the harbour nearest to .*\.$/, // 10: clue B
];
const FIN = [
  /^A lantern waits on the open water, /,
  /A lantern waits there\.$/,
  /^At the lantern, /,
  /open water at \d/,
  /^A lantern waits on the open water, .* of NEAR\.$/, // 4: clue A
  /^From the harbour nearest to .* A lantern waits there\.$/, // 5: clue B
  /^A lantern waits on the open water, .* of the harbour nearest to .*\.$/, // 6: clue B
];
const word = (t: string, w: string): boolean => new RegExp(`\\b${w}\\b`).test(t);

/** Check one clause-bearing line against the true offset from (ax, az) to (x, z). */
function checkLine(line: string, anchor: string, ax: number, az: number, x: number, z: number): void {
  const dx = x - ax,
    dz = z - az,
    rest = line.replace(anchor, ''),
    truth = pointOf(dx, dz),
    back = pointOf(-dx, -dz);
  if (/You will find the place at |open water at /.test(line)) {
    assert.ok(line.endsWith(latLong(x, z).replace('  ', ', ') + '.'), line);
    return;
  }
  const h = /(\d{3})°/.exec(line);
  if (h) {
    const t = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360,
      d = Math.abs(Number(h[1]) - t);
    assert.ok(Math.min(d, 360 - d) <= 2.5 + 1e-9, line);
    assert.ok(line.includes(spanOf(Math.hypot(dx, dz))) && line.includes(anchor), line);
    return;
  }
  assert.ok(line.includes(spanOf(Math.hypot(dx, dz))) && line.includes(anchor), line);
  if (/away from the|turn your back|will be .* away, to the|At the lantern/.test(line)) {
    assert.ok(word(rest, back) && !word(rest, truth), line);
    return;
  }
  assert.ok(word(rest, truth), line);
}

/** Check a clue A/B line (step or finale) against the clue city; returns the form index (8 A, 9/10 B) or -1 if it is a base form. */
function checkClue(
  line: string,
  prev: string,
  near: CityRef | null,
  port: CityRef | null,
  x: number,
  z: number,
  fin: boolean,
): number {
  const tail = fin ? / A lantern waits there\.$/ : /$^/;
  const lead = /^A lantern waits on the open water, /;
  if (port && line.startsWith('From the harbour nearest to ')) {
    checkLine(line.replace(tail, ''), `the harbour nearest to ${prev}`, port.x, port.z, x, z);
    return 9;
  }
  if (port && line.endsWith(` of the harbour nearest to ${prev}.`)) {
    checkLine(line.replace(lead, 'It lies '), `the harbour nearest to ${prev}`, port.x, port.z, x, z);
    return 10;
  }
  if (near && line.endsWith(` of ${near.name}.`) && !/^From |^At /.test(line)) {
    checkLine(line.replace(lead, 'It lies '), near.name, near.x, near.z, x, z);
    return 8;
  }
  return -1;
}
/** Check a non-near finale line against the last step. */
function checkFar(f: Poem, fl: string): void {
  const n = f.steps.length,
    last = f.steps[n - 1]!;
  checkLine(
    fl.replace(/^A lantern waits on the open water, /, 'It lies ').replace(/\. A lantern waits there\.$/, '.'),
    anchorOf(f, n),
    last.x,
    last.z,
    f.finale.x,
    f.finale.z,
  );
}
/** The clause part of a step line (after the skeleton). */
const clauseOf = (v: string): string =>
  v.slice(Math.max(...['It lies ', 'From ', 'At ', 'You will '].map((m) => v.lastIndexOf(' ' + m))) + 1);

test('every clause form is accurate and reachable; bearings use way phrases', () => {
  const forms = new Set<number>(),
    fins = new Set<number>(),
    ways = new Set<string>();
  for (const f of poems) {
    f.steps.forEach((s, i) => {
      const v = verseOf(f, i);
      if (s.type === 'bearing') {
        const w = WAYS[s.dir!].find((p) => v.includes(p));
        assert.ok(w, v);
        const a = i === 0 ? f.city : f.steps[i - 1]!,
          [vx, vz] = DIR_V[s.dir!];
        assert.ok(Math.hypot(s.x - (a.x + vx * s.n! * 100), s.z - (a.z + vz * s.n! * 100)) < 1e-6, v);
        ways.add(w);
        assert.ok(v.endsWith(` Measure the distance from ${anchorOf(f, i)}.`), v);
        assert.ok(!/\d+°\d{2}\.\d′/.test(v) && !/It lies/.test(v), v);
        return;
      }
      const a = i === 0 ? f.city : f.steps[i - 1]!,
        c = clauseOf(v),
        ck = checkClue(c, anchorOf(f, i), s.near, s.port, s.x, s.z, false);
      if (ck >= 0) {
        forms.add(ck);
        return;
      }
      const k = ALL.findIndex((r) => r.test(c));
      assert.ok(k >= 0 && k < 8, v);
      forms.add(k);
      checkLine(c, anchorOf(f, i), a.x, a.z, s.x, s.z);
    });
    const fl = finaleOf(f);
    const fk = checkClue(fl, anchorOf(f, f.steps.length), f.finale.near, f.finale.port, f.finale.x, f.finale.z, true);
    if (fk >= 0) {
      fins.add(fk - 4);
      continue;
    }
    fins.add(FIN.findIndex((r) => r.test(fl)));
    checkFar(f, fl);
  }
  assert.equal(forms.size, 11, [...forms].join());
  assert.deepEqual(
    [...fins].sort((a, b) => a - b),
    [0, 1, 2, 3, 4, 5, 6],
  );
  assert.equal(ways.size, 12);
});

test('without near/port cities, no clue form is used and every line stays accurate', () => {
  for (const p of poems) {
    const f: Poem = {
      ...p,
      steps: p.steps.map((s) => ({ ...s, near: null, port: null })),
      finale: { ...p.finale, near: null, port: null },
    };
    f.steps.forEach((s, i) => {
      if (s.type === 'bearing') return;
      const v = verseOf(f, i),
        a = i === 0 ? f.city : f.steps[i - 1]!,
        c = clauseOf(v);
      assert.ok(!/nearest to/.test(v) && !/harbour nearest/.test(v), v);
      checkLine(c, anchorOf(f, i), a.x, a.z, s.x, s.z);
    });
    const fl = finaleOf(f);
    assert.ok(!/harbour nearest/.test(fl), fl);
    checkFar(f, fl);
  }
});
