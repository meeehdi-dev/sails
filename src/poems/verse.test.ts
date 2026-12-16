/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandsInCell } from '../world/gen.ts';
import { THEME_IDS } from '../world/themes.ts';
import { latLong } from '../ui/mapview.ts';
import { STEP_TYPES, poemOf, type Poem } from './poem.ts';
import { anchorOf, closerOf, finaleOf, hintOf, openerOf, pointOf, spanOf, verseOf } from './verse.ts';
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
      lines.push(verseOf(f, i), hintOf(f, i));
      assert.equal(verseOf(f, i), verseOf(f, i));
    });
    for (const l of [...lines, finaleOf(f)])
      assert.ok(l.length > 5 && !/[{}]/.test(l) && !l.includes('  '), `${f.cityId}: ${l}`);
    for (const l of [...lines.filter((_, k) => k < 2 || k % 2 === 0), finaleOf(f)])
      assert.ok(!/metres|\d/.test(strip(l)), `${f.cityId}: ${l}`);
    f.steps.forEach((_, i) => assert.ok(!/metres|\d/.test(hintOf(f, i)), hintOf(f, i)));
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
const DIRWORD = { W: 'setting sun', E: 'rising sun', N: 'pole star' } as const;
const ALL = [
  /It lies .* of /,
  /, sail \w+ for /,
  /away from the \w+\.$/,
  /turn your back to the/,
  /From that place, /,
  /, steer \d{3}° for /,
  /turn until your compass shows \d{3}°, and sail/,
  /You will find the place at /,
];
const FIN = [
  /^A lantern waits on the open water, /,
  /A lantern waits there\.$/,
  /^At the lantern, /,
  /open water at \d/,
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

test('every clause form is accurate and reachable; bearings use way phrases', () => {
  const forms = new Set<number>(),
    fins = new Set<number>(),
    ways = new Set<string>();
  for (const f of poems) {
    f.steps.forEach((s, i) => {
      const v = verseOf(f, i),
        h = hintOf(f, i);
      assert.equal(/It lies /.test(h), s.type !== 'bearing');
      if (s.type === 'bearing') {
        const w = WAYS[s.dir!].find((p) => v.includes(p));
        assert.ok(w, v);
        ways.add(w);
        assert.ok(!/\d+°\d{2}\.\d′/.test(v) && !/It lies/.test(v), v);
        assert.ok(h.includes(`the ${DIRWORD[s.dir!]}`), h);
        return;
      }
      const a = i === 0 ? f.city : f.steps[i - 1]!,
        c = v.slice(Math.max(...['It lies ', 'From ', 'At ', 'You will '].map((m) => v.lastIndexOf(' ' + m))) + 1);
      const k = ALL.findIndex((r) => r.test(c));
      assert.ok(k >= 0, v);
      forms.add(k);
      checkLine(c, anchorOf(f, i), a.x, a.z, s.x, s.z);
    });
    const n = f.steps.length,
      last = f.steps[n - 1]!,
      fl = finaleOf(f);
    fins.add(FIN.findIndex((r) => r.test(fl)));
    checkLine(
      fl.replace(/^A lantern waits on the open water, /, 'It lies ').replace(/\. A lantern waits there\.$/, '.'),
      anchorOf(f, n),
      last.x,
      last.z,
      f.finale.x,
      f.finale.z,
    );
  }
  assert.equal(forms.size, 8, [...forms].join());
  assert.deepEqual(
    [...fins].sort((a, b) => a - b),
    [0, 1, 2, 3],
  );
  assert.equal(ways.size, 12);
});
