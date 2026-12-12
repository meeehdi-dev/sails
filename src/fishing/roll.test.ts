import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEATHER_STATES } from '../sky/weather.ts';
import { THEME_IDS } from '../world/themes.ts';
import { mulberry32 } from '../world/rng.ts';
import { WATER_TYPES } from './bite.ts';
import { RARITY_WEIGHT, matches, rollSpecies, totalWeight, weightOf, type RollContext } from './roll.ts';
import { SPECIES } from './species.ts';

const ctx = (o: Partial<RollContext> = {}): RollContext => ({
  water: 'open',
  theme: null,
  hour: 12,
  weather: 'clear',
  moon: 0.2,
  festival: false,
  ...o,
});

test('about 30 species: 12 common, 12 conditional, 6 legends, unique ids', () => {
  const n = (r: string): number => SPECIES.filter((s) => s.rarity === r).length;
  assert.deepEqual([n('common'), n('conditional'), n('legend')], [12, 12, 6]);
  assert.equal(new Set(SPECIES.map((s) => s.id)).size, SPECIES.length);
  for (const s of SPECIES) {
    assert.ok(s.name && s.hint && s.cm[0] > 0 && s.cm[1] > s.cm[0], s.id);
    assert.equal(s.shape.palette.length, 3);
  }
});

test('every species is reachable under some conditions', () => {
  const themes = [null, ...THEME_IDS];
  const left = new Set(SPECIES.map((s) => s.id));
  for (const water of WATER_TYPES)
    for (const theme of themes)
      for (const weather of WEATHER_STATES)
        for (let hour = 0; hour < 24; hour++)
          for (let m = 0; m < 8; m++)
            for (const festival of [false, true]) {
              const c = ctx({ water, theme, weather, hour, moon: m / 8, festival });
              for (const s of SPECIES) if (matches(s.when, c) && (festival || !s.when.festival)) left.delete(s.id);
              // with the festival off, only festival-only species may stay unreachable
              if (!festival) for (const s of SPECIES) if (matches(s.when, c)) assert.equal(!!s.when.festival, false);
            }
  assert.deepEqual([...left], []);
});

test('festival-only fish need a festival; theme-bound fish need that theme', () => {
  const carp = SPECIES.find((s) => s.when.festival)!;
  assert.equal(matches(carp.when, ctx({ water: 'city', festival: false })), false);
  assert.equal(matches(carp.when, ctx({ water: 'city', festival: true })), true);
  const koi = SPECIES.find((s) => s.id === 'harbour-koi')!;
  assert.equal(matches(koi.when, ctx({ water: 'city', theme: 'fjord' })), false);
  assert.equal(matches(koi.when, ctx({ water: 'city', theme: 'sakura' })), true);
  assert.equal(matches(koi.when, ctx({ water: 'open' })), false);
});

test('hour ranges wrap past midnight', () => {
  const smelt = SPECIES.find((s) => s.id === 'lantern-smelt')!;
  for (const [h, ok] of [
    [23, true],
    [2, true],
    [4, false],
    [12, false],
    [21, true],
  ] as const)
    assert.equal(matches(smelt.when, ctx({ hour: h })), ok, String(h));
});

test('rolls are deterministic, in range, and legends are rare', () => {
  const c = ctx({ water: 'open', hour: 5, weather: 'clear' }); // the Tidewarden's moment
  const a = mulberry32(5),
    b = mulberry32(5);
  for (let i = 0; i < 50; i++) {
    const x = rollSpecies(c, a);
    const [id, cm] = [x.species.id, x.cm];
    const y = rollSpecies(c, b);
    assert.equal(id, y.species.id);
    assert.equal(cm, y.cm);
    assert.ok(cm >= x.species.cm[0] && cm <= x.species.cm[1]);
  }
  const rng = mulberry32(99);
  let legends = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) if (rollSpecies(c, rng).species.rarity === 'legend') legends++;
  const expect =
    (weightOf(
      SPECIES.find((s) => s.id === 'old-tidewarden')!,
      c,
    ) /
      totalWeight(c)) *
    n;
  assert.ok(legends > 0 && legends / n < 0.06, `legends ${legends / n}`);
  assert.ok(Math.abs(legends - expect) < expect * 0.3, `${legends} vs ${expect}`);
  assert.ok(RARITY_WEIGHT.legend * 10 < RARITY_WEIGHT.common);
});

test('no legend can bite at noon over a plain island', () => {
  const rng = mulberry32(1);
  let legends = 0;
  const n = 20000;
  for (let i = 0; i < n; i++)
    if (rollSpecies(ctx({ water: 'island', hour: 14 }), rng).species.rarity === 'legend') legends++;
  assert.equal(legends, 0); // none can bite at noon over a plain island
});

test('only matching species are rolled', () => {
  const rng = mulberry32(8);
  const c = ctx({ water: 'mist', hour: 23, weather: 'clear' });
  for (let i = 0; i < 500; i++) assert.ok(matches(rollSpecies(c, rng).species.when, c));
});
