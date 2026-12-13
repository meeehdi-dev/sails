/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY_REAL_S, LUNAR_DAYS, WORLD_EPOCH_MS, worldClock, type WorldClock } from './clock.ts';
import {
  BY_NIGHT,
  CYCLE_S,
  FESTIVALS,
  countdownText,
  festivalAt,
  festivalOffsetMs,
  nextFestivals,
  nightEndSec,
  lunarNight,
  nightStartSec,
  reminderDue,
} from './festival.ts';
import { THEME_IDS, type ThemeId } from './themes.ts';
import { cityOf } from './city.ts';
import { decorate } from './decor.ts';
import { islandsInCell } from './gen.ts';
import { STRIDE, festiveLayout, KIND, stiltLift } from './festivelayout.ts';

const clock = (sec: number): WorldClock =>
  worldClock(WORLD_EPOCH_MS + sec * 1000, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });

test('festival: every theme owns one night of the cycle, and most nights are empty', () => {
  assert.equal(BY_NIGHT.length, LUNAR_DAYS);
  assert.equal(BY_NIGHT.flat().length, THEME_IDS.length);
  assert.equal(new Set(BY_NIGHT.flat()).size, 12);
  assert.ok(BY_NIGHT.filter((n) => n.length === 0).length >= LUNAR_DAYS / 2);
  for (const t of THEME_IDS) assert.ok(BY_NIGHT[FESTIVALS[t].night]!.includes(t));
});

test('festival: active only at night on its lunar night, which is the sky moon phase', () => {
  const out: ThemeId[] = [];
  for (let s = 0; s < CYCLE_S * 2; s += 301) {
    const c = clock(s);
    festivalAt(s, out);
    if (!c.night) assert.equal(out.length, 0, `day at ${s}`);
    for (const t of out)
      assert.equal(FESTIVALS[t].night, Math.round(c.moon * LUNAR_DAYS) % LUNAR_DAYS, `night at ${s}`);
  }
});

test('festival: night edges match the clock', () => {
  for (const d of [0, 3, 41]) {
    assert.equal(clock(nightStartSec(d) - 0.01).night, false);
    assert.equal(clock(nightStartSec(d) + 0.01).night, true);
    assert.equal(clock(nightEndSec(d) - 0.01).night, true);
    assert.equal(clock(nightEndSec(d) + 0.01).night, false);
  }
});

test('festival: every theme celebrates exactly once per moon cycle, one night long', () => {
  for (const base of [0, 5 * CYCLE_S, 1234 * CYCLE_S]) {
    const nights = new Map<ThemeId, number[]>();
    const day0 = Math.floor(base / DAY_REAL_S);
    for (let d = day0; d < day0 + LUNAR_DAYS; d++)
      for (const t of BY_NIGHT[lunarNight(d)]!) nights.set(t, [...(nights.get(t) ?? []), d]);
    for (const t of THEME_IDS) assert.equal(nights.get(t)?.length, 1, t);
  }
});

test('festival: nextFestivals counts down, lists the active first and wraps the cycle', () => {
  const s = nightStartSec(FESTIVALS.sakura.night - 1) + 100;
  const list = nextFestivals(s, 13);
  assert.equal(list.length, 13);
  assert.ok(list[0]!.active && list[0]!.in === 0);
  const pos = list.filter((f) => f.active).map((f) => f.theme);
  const out: ThemeId[] = [];
  assert.deepEqual(pos, festivalAt(s, out));
  for (let i = 1; i < list.length; i++) assert.ok(list[i]!.start >= list[i - 1]!.start);
  const first = list.find((f) => !f.active)!;
  assert.ok(Math.abs(first.in - (first.start - s)) < 1e-6 && first.in > 0);
  // the 12 distinct themes come within one cycle
  assert.equal(new Set(nextFestivals(s, 12).map((f) => f.theme)).size, 12);
  assert.equal(nextFestivals(0, 0).length, 0);
});

test('festival: by day nothing is active; some nights are empty', () => {
  const noon = 7 * DAY_REAL_S + DAY_REAL_S / 2;
  assert.deepEqual(festivalAt(noon, []), []);
  const f = nextFestivals(noon, 1)[0]!;
  assert.equal(f.active, false);
  assert.ok(f.in > 0);
  const empty = BY_NIGHT.findIndex((n) => n.length === 0);
  const d = (empty + LUNAR_DAYS - 1) % LUNAR_DAYS; // the day whose evening is lunar night `empty`
  assert.deepEqual(festivalAt(nightStartSec(d) + 60, []), []);
  assert.deepEqual(festivalAt(nightEndSec(d) - 1, []), []);
});

test('festival: a festival night spans its night exactly and the neighbours stay quiet', () => {
  const t = FESTIVALS.sakura;
  const d = ((t.night + LUNAR_DAYS - 1) % LUNAR_DAYS) + LUNAR_DAYS * 3;
  assert.deepEqual(festivalAt(nightStartSec(d) - 1, []), []);
  assert.deepEqual(festivalAt(nightStartSec(d) + 1, []), ['sakura']);
  assert.deepEqual(festivalAt(nightEndSec(d) - 1, []), ['sakura']);
  assert.deepEqual(festivalAt(nightEndSec(d) + 1, []), []);
});

test('festival: reminder fires once inside the lead window', () => {
  const s = nightStartSec(4);
  assert.equal(reminderDue(s - 61, 60, -1), -1);
  assert.equal(reminderDue(s - 59, 60, -1), s);
  assert.equal(reminderDue(s - 59, 60, s), -1);
  assert.equal(reminderDue(s + 1, 60, -1), -1);
});

test('festival: countdown text', () => {
  assert.equal(countdownText(0), '0 s');
  assert.equal(countdownText(44.2), '45 s');
  assert.equal(countdownText(725), '12 min 05 s');
  assert.equal(countdownText(7620), '2 h 07 min');
});

test("festival: the debug offset lands inside that theme's night", () => {
  const out: ThemeId[] = [];
  for (const t of THEME_IDS) {
    const now = WORLD_EPOCH_MS + 123_456_789;
    const sec = (now + festivalOffsetMs(now, t) - WORLD_EPOCH_MS) / 1000;
    assert.ok(festivalAt(sec, out).includes(t), t);
    assert.ok(clock(sec).hour > 22.9 && clock(sec).hour < 23.1);
  }
});

test('festival lights: at least 90% of the lights stay out of every building box, for every theme', () => {
  const seed = 1234;
  for (const theme of THEME_IDS) {
    let total = 0,
      inside = 0;
    for (let c = -30; c < 30 && total < 3000; c++)
      for (const isle of islandsInCell(c, 4, seed)) {
        if (!isle.city) continue;
        const decor = decorate(isle, seed, theme),
          city = cityOf(isle, seed, decor, theme)!;
        const lay = festiveLayout(isle, seed, city, decor);
        const lift = stiltLift(theme);
        for (let n = 0; n < lay.n; n++) {
          const o = n * STRIDE,
            kind = lay.data[o + 7]!;
          if (kind === KIND.halo || kind === KIND.parade || kind === KIND.firework || kind === KIND.firefly) continue;
          const x = lay.data[o]! + isle.x,
            y = lay.data[o + 1]!,
            z = lay.data[o + 2]! + isle.z;
          total++;
          for (const b of city.buildings) {
            const dx = x - b.x,
              dz = z - b.z,
              s = Math.sin(b.yaw),
              k = Math.cos(b.yaw);
            const u = dx * k - dz * s,
              v = dx * s + dz * k; // either rotation sign: a point inside the footprint box is inside for the right one
            const inBox = (a: number, e: number): boolean => Math.abs(a) < e;
            const wallTop = b.y + lift + b.h;
            const hit = (uu: number, vv: number): boolean => inBox(uu, b.w / 2) && inBox(vv, b.d / 2);
            if ((hit(u, v) || hit(dx * k + dz * s, -dx * s + dz * k)) && y > b.y && y < wallTop) {
              inside++;
              break;
            }
          }
        }
      }
    assert.ok(total > 0, theme);
    assert.ok(inside / total <= 0.1, `${theme}: ${inside}/${total} lights inside walls`);
  }
});
