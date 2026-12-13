import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LAST_STAGE,
  SAIL_SEC,
  advance,
  canWater,
  emptyPot,
  harvest,
  localDay,
  lush,
  plant,
  water,
  type Pot,
} from './growth.ts';
import { sanitizeGarden } from './store.ts';
import { SPECIES, speciesForTheme } from './species.ts';
import { THEME_IDS } from '../world/themes.ts';

const D = 20_000;
const fresh = (): Pot => plant(emptyPot(), 'monstera', D);

test('localDay follows the local zone, not UTC', () => {
  const t = Date.UTC(2026, 5, 10, 23, 30); // 23:30 UTC on day N
  const utc = Math.floor(t / 86_400_000);
  assert.equal(localDay(t, 0), utc);
  assert.equal(localDay(t, -120), utc + 1); // UTC+2: already the next date
  assert.equal(localDay(t, 300), utc); // UTC-5: 18:30, same date
  assert.equal(localDay(Date.UTC(2026, 5, 10, 3, 0), 300), utc - 1); // UTC-5: 22:00 the day before
});

test('a DST-like offset change (one hour) moves the date only across local midnight', () => {
  const t = Date.UTC(2026, 2, 8, 6, 30); // 06:30 UTC
  assert.equal(localDay(t, 420), localDay(t, 360) - 1); // UTC-7: 23:30 the day before; UTC-6: 00:30
  const noon = Date.UTC(2026, 2, 8, 19, 0);
  assert.equal(localDay(noon, 420), localDay(noon, 360)); // midday: no change
});

test('a session across midnight pays the next date separately', () => {
  let p = plant(emptyPot(), 'monstera', D - 1);
  p = advance(p, D, 200); // before midnight: counts toward date D
  p = advance(p, D + 1, 200); // after midnight: a fresh date, 200 s only
  assert.equal(p.stage, 0);
  p = advance(p, D + 1, 100);
  assert.equal(p.stage, 1);
});

test('travelling east by more than a day (date jumps forward then back) never double-pays', () => {
  let p = advance(fresh(), D + 1, SAIL_SEC);
  assert.equal(p.stage, 1);
  p = advance(p, D + 3, 10); // flew east: two dates ahead
  assert.equal(p.stage, 1);
  p = advance(p, D + 2, SAIL_SEC); // and back one date: same (later) date, only 310 s in total
  assert.equal(p.stage, 2);
  p = advance(p, D + 3, SAIL_SEC);
  assert.equal(p.stage, 2);
});

test('seconds survive a save and reload and keep accumulating', () => {
  let p = advance(fresh(), D + 1, 100.37);
  const back = sanitizeGarden(JSON.parse(JSON.stringify({ pots: [p], seeds: {}, given: [], open: false }))).pots[0]!;
  assert.equal(back.sec, p.sec);
  p = advance(back, D + 1, 200);
  assert.equal(p.stage, 1);
});

test('a stage needs 5 minutes sailed on a date, split over sessions', () => {
  let p = fresh();
  p = advance(p, D, SAIL_SEC); // the planting day is already paid
  assert.equal(p.stage, 0);
  p = advance(p, D + 1, 120);
  assert.equal(p.stage, 0);
  p = advance(p, D + 1, 179);
  assert.equal(p.stage, 0);
  p = advance(p, D + 1, 1);
  assert.equal(p.stage, 1);
  p = advance(p, D + 1, 3600); // the same date never pays twice
  assert.equal(p.stage, 1);
});

test('gaps of many days grow one stage, not many', () => {
  let p = advance(fresh(), D + 400, SAIL_SEC);
  assert.equal(p.stage, 1);
  p = advance(p, D + 401, SAIL_SEC);
  assert.equal(p.stage, 2);
});

test('it stops at seeds and never dies', () => {
  let p = fresh();
  for (let i = 1; i < 30; i++) p = advance(p, D + i * 10, SAIL_SEC);
  assert.equal(p.stage, LAST_STAGE);
  assert.ok(p.species);
});

test('no sailing, no growth (and junk input is ignored)', () => {
  let p = advance(fresh(), D + 1, 299);
  p = advance(p, D + 2, 100);
  assert.equal(p.stage, 0);
  assert.equal(advance(p, NaN, 1000), p);
  assert.equal(advance(p, D + 2, -50).sec, 100);
  assert.equal(advance(p, D + 2, NaN).sec, 100);
});

test('the clock going backwards a little stays on the same date; far back is a new date', () => {
  let p = advance(fresh(), D + 5, SAIL_SEC);
  assert.equal(p.stage, 1);
  p = advance(p, D + 4, SAIL_SEC);
  assert.equal(p.stage, 1);
  assert.equal(p.day, D + 5);
  assert.equal(advance(p, D - 100, SAIL_SEC).stage, 2);
});

test('an empty pot does nothing; planting mid-day waits for the next date', () => {
  const e = advance(emptyPot(), D, 9999);
  assert.equal(e.species, null);
  assert.equal(e.stage, 0);
  assert.equal(advance(fresh(), D, 9999).stage, 0);
});

test('watering counts once a date and makes the plant lusher', () => {
  let p = fresh();
  assert.ok(canWater(p, D));
  p = water(p, D);
  assert.equal(p.water, 1);
  assert.ok(!canWater(p, D));
  assert.equal(water(p, D).water, 1);
  assert.ok(canWater(p, D + 1));
  assert.equal(lush(p), 0);
  for (let i = 1; i <= 10; i++) p = water(p, D + i);
  assert.equal(p.water, 8);
  assert.equal(lush(p), 2);
  assert.equal(water(emptyPot(), D).water, 0);
});

test('rain at an open porthole waters like a hand does (same call, once a date)', () => {
  const p = water(water(fresh(), D), D);
  assert.equal(p.water, 1);
});

test('harvest only at the seeds stage; yield follows watering; the pot empties', () => {
  let p = fresh();
  assert.equal(harvest(p), null);
  for (let i = 1; i <= 5; i++) p = water(advance(p, D + i, SAIL_SEC), D + i);
  assert.equal(p.stage, LAST_STAGE);
  const h = harvest(p)!;
  assert.equal(h.seeds, 1 + lush(p));
  assert.equal(h.pot.species, null);
});

test('species cover every theme once, with unique ids', () => {
  assert.equal(new Set(SPECIES.map((s) => s.id)).size, SPECIES.length);
  for (const t of THEME_IDS) assert.equal(speciesForTheme(t).theme, t);
});

test('sanitizeGarden repairs junk and caps', () => {
  assert.equal(sanitizeGarden(null).pots.length, 1);
  const g = sanitizeGarden({
    pots: [{ species: 'nope' }, { species: 'monstera', stage: 99, water: -4 }, {}, {}, {}, {}],
    seeds: { monstera: 5000, glowcap: 3, bogus: 1 },
    given: ['glowcap', 'x'],
    open: 'yes',
  });
  assert.equal(g.pots.length, 1);
  assert.equal(g.pots[0]!.species, null);
  assert.deepEqual(g.seeds, { glowcap: 3 });
  assert.deepEqual(g.given, ['glowcap']);
  assert.equal(g.open, false);
});
