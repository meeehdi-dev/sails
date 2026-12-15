import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bonfireGain,
  cityMusicGain,
  makeWeatherGains,
  thunderDelay,
  thunderMix,
  weatherGains,
  sailNear,
  MAX_RAIN_GAIN,
  RAIN_QUIET,
  type WeatherMixIn,
  chatterGain,
  beachGain,
  createFlutter,
  createSplashes,
  splashRate,
  BEACH_END,
  createQuiet,
  createTriggers,
  crossfade,
  lifeGain,
  makeTriggerOut,
  shoreGain,
  QUIET_EVERY,
  QUIET_LEN,
  type TriggerInput,
  thudGain,
  knockGain,
  THUD_MAX_GAIN,
  KNOCK_MAX_GAIN,
} from './mix.ts';

test('crossfade is equal power', () => {
  const p = { a: 0, b: 0 };
  for (let t = 0; t <= 1; t += 0.05) {
    crossfade(t, p);
    assert.ok(Math.abs(p.a ** 2 + p.b ** 2 - 1) < 1e-9);
  }
  crossfade(-1, p);
  assert.equal(p.a, 1);
  crossfade(NaN, p);
  assert.equal(p.a, 1);
});

test('shore gain: full near, 0 at the limit, monotonic', () => {
  assert.equal(shoreGain(0), 1);
  assert.equal(shoreGain(10), 1);
  assert.equal(shoreGain(90), 0);
  assert.equal(shoreGain(900), 0);
  for (let d = 0; d < 160; d += 5) assert.ok(shoreGain(d + 5) <= shoreGain(d));
});

test('life gain: needs trees, fades in from 70 m', () => {
  assert.equal(lifeGain(10, false), 0);
  assert.equal(lifeGain(70, true), 0);
  assert.equal(lifeGain(500, true), 0);
  assert.equal(lifeGain(20, true), 1);
  for (let d = 0; d < 80; d += 5) assert.ok(lifeGain(d + 5, true) <= lifeGain(d, true));
});

const calm: TriggerInput = {
  rollV: 0,
  yawRate: 0,
  sailPhi: 0.5,
  belly: 0.5,
  speed: 3,
  pitchV: 0,
  hoist: 1,
  sails: true,
};
const run = (tr: ReturnType<typeof createTriggers>, s: TriggerInput, quiet: boolean, n: number, dt = 1 / 60) => {
  const o = makeTriggerOut();
  const c = { rope: 0, flap: 0, small: 0, big: 0 };
  for (let i = 0; i < n; i++) {
    tr.step(dt, s, quiet, o);
    c.rope += +o.rope;
    c.flap += +o.flap;
    c.small += +o.small;
    c.big += +o.big;
  }
  return c;
};

test('calm sea: no triggers', () => {
  assert.deepEqual(
    run(
      createTriggers(() => 0.5),
      calm,
      false,
      600,
    ),
    { rope: 0, flap: 0, small: 0, big: 0 },
  );
});

test('slams fire once per cooldown, big outranks small', () => {
  const tr = createTriggers(() => 0.5);
  const small = run(tr, { ...calm, pitchV: -0.35 }, false, 60 * 3); // 3 s < 3.5 s cooldown
  assert.equal(small.small, 1);
  const tr2 = createTriggers(() => 0.5);
  const big = run(tr2, { ...calm, speed: 5, pitchV: -0.5 }, false, 60 * 5);
  assert.equal(big.big, 1);
  assert.equal(big.small, 0);
  assert.equal(
    run(
      createTriggers(() => 0.5),
      { ...calm, speed: 0.5, pitchV: -0.5 },
      false,
      60,
    ).small,
    0,
  ); // too slow
});

test('luff flap: only with the sail hoisted, also in irons; never for motor boats', () => {
  const irons = { ...calm, belly: 0, speed: 3 };
  const flaps = (s: TriggerInput) =>
    run(
      createTriggers(() => 0),
      s,
      false,
      60 * 20,
    ).flap;
  assert.ok(flaps(irons) > 0, 'hoisted, in irons, moving');
  assert.ok(flaps({ ...irons, speed: 0 }) > 0, 'hoisted, stopped');
  assert.equal(flaps({ ...irons, hoist: 0.2 }), 0, 'dropped sail');
  assert.equal(flaps({ ...irons, sails: false }), 0, 'motor boat');
  assert.equal(flaps({ ...irons, sails: false, hoist: 1, speed: 0 }), 0);
});

test('rope creak on fast roll change, cooldown holds, quiet silences', () => {
  const tr = createTriggers(() => 0);
  const o = makeTriggerOut();
  let n = 0;
  for (let i = 0; i < 60 * 5; i++) {
    tr.step(1 / 60, { ...calm, rollV: i % 2 ? 0.1 : -0.1 }, false, o);
    n += +o.rope;
  }
  assert.ok(n <= 1); // 5 s < 7 s min cooldown (initial 3 s) -> at most one
  assert.deepEqual(
    run(
      createTriggers(() => 0),
      { ...calm, pitchV: -0.5, speed: 5 },
      true,
      600,
    ),
    { rope: 0, flap: 0, small: 0, big: 0 },
  );
});

test('quiet schedule stays within bounds', () => {
  const q = createQuiet(Math.random);
  let since = 0,
    len = 0,
    was = false;
  for (let i = 0; i < 60 * 3600 * 4; i++) {
    const now = q.update(1);
    if (now) len++;
    else since++;
    if (now && !was) {
      assert.ok(since >= QUIET_EVERY[0] - 1 && since <= QUIET_EVERY[1] + 1, `gap ${since}`);
      since = 0;
      len = 0;
    }
    if (!now && was) assert.ok(len >= QUIET_LEN[0] - 1 && len <= QUIET_LEN[1] + 1, `len ${len}`);
    was = now;
  }
});

test('beach gain: full near, exactly 0 at its end (longer reach than the shore loop), monotonic', () => {
  assert.equal(beachGain(15), 1);
  assert.equal(beachGain(BEACH_END), 0);
  assert.equal(beachGain(500), 0);
  assert.ok(beachGain(100) > 0 && shoreGain(100) === 0);
  for (let d = 0; d < 190; d += 5) assert.ok(beachGain(d + 5) <= beachGain(d));
});

test('splash rate: 0 when stopped, rises with speed; scheduler fires on the bow going down', () => {
  assert.equal(splashRate(0), 0);
  for (let f = 0.1; f < 0.85; f += 0.1) assert.ok(splashRate(f + 0.1) > splashRate(f));
  const count = (sp: number, secs: number): number => {
    const s = createSplashes(() => 0.5);
    let n = 0;
    for (let i = 0; i < 60 * secs; i++) if (s.step(1 / 60, sp, Math.sin((i / 60) * 2 * Math.PI * 0.4), false) > 0) n++;
    return n;
  };
  assert.equal(count(0, 60), 0);
  assert.ok(count(0.2, 60) > 0 && count(1, 60) > count(0.2, 60));
});

test('flutter: none when slow or quiet, more often when fast', () => {
  const count = (sp: number, q: boolean): number => {
    const f = createFlutter(() => 0.5);
    let n = 0;
    for (let i = 0; i < 60 * 60; i++) if (f.step(1 / 60, sp, q) > 0) n++;
    return n;
  };
  assert.equal(count(0, false), 0);
  assert.equal(count(1, true), 0);
  assert.ok(count(1, false) > count(0.3, false));
});

test('city curves: endpoints, monotone, smooth', () => {
  const cases: [(d: number) => number, number, number, number][] = [
    [cityMusicGain, 25, 110, -1],
    [chatterGain, 15, 80, -1],
    [bonfireGain, 8, 40, -1],
  ];
  for (const [f, a, b, dir] of cases) {
    assert.equal(f(dir < 0 ? a : a), dir < 0 ? 1 : 0);
    assert.equal(f(dir < 0 ? b : b), dir < 0 ? 0 : 1);
    assert.equal(f(0), dir < 0 ? 1 : 0);
    assert.equal(f(1e5), dir < 0 ? 0 : 1);
    assert.ok(Math.abs(f((a + b) / 2) - 0.5) < 1e-9);
    let prev = f(0);
    for (let d = 0; d <= 400; d += 5) {
      const v = f(d);
      assert.ok(dir < 0 ? v <= prev + 1e-12 : v >= prev - 1e-12);
      prev = v;
    }
  }
});

const wx = (o: Partial<WeatherMixIn> = {}): WeatherMixIn => ({
  rain: 0,
  drizzle: 0,
  wet: 0,
  night: 0,
  near: 0.5,
  quiet: false,
  ...o,
});

test('weatherGains: silent in clear weather', () => {
  assert.deepEqual(weatherGains(wx(), makeWeatherGains()), { canvas: 0, deck: 0, glass: 0, drizzle: 0, dripRate: 0 });
});

test('weatherGains: rain total is bounded, grows with rain, canvas leads near the sail', () => {
  const g = (rain: number, near: number, night = 0) => weatherGains(wx({ rain, near, night }), makeWeatherGains());
  const sum = (x: ReturnType<typeof g>) => x.canvas + x.deck + x.glass;
  assert.ok(sum(g(1, 0.5, 1)) <= MAX_RAIN_GAIN + 1e-9);
  for (const n of [0, 0.5, 1]) for (const nt of [0, 0.5, 1]) assert.ok(g(1, n, nt).deck >= 0);
  assert.ok(sum(g(0.2, 0.5)) < sum(g(0.6, 0.5)));
  const near = g(1, 1),
    far = g(1, 0);
  assert.ok(near.canvas > near.deck && near.canvas > near.glass);
  assert.ok(far.deck > far.canvas);
  assert.ok(g(1, 0.5, 1).glass > g(1, 0.5, 0).glass);
  assert.ok(g(1, 0.5, 0).glass < g(1, 0.5, 0).canvas, 'glass stays a subtle touch');
});

test('weatherGains: under the cabin roof the sail goes quiet and the wood leads', () => {
  const out = (roof: number) => weatherGains(wx({ rain: 1, near: 1, night: 1, roof }), makeWeatherGains());
  const a = out(0),
    b = out(1);
  assert.ok(b.canvas < a.canvas / 4 && b.deck > b.canvas && b.glass > a.glass);
  assert.ok(Math.abs(b.canvas + b.deck + b.glass - (a.canvas + a.deck + a.glass)) < 1e-9, 'same total');
});

test('weatherGains: quiet dips rain; drips only after the rain, following wet', () => {
  const a = weatherGains(wx({ rain: 1 }), makeWeatherGains()),
    q = weatherGains(wx({ rain: 1, quiet: true }), makeWeatherGains());
  assert.ok(Math.abs(q.canvas / a.canvas - RAIN_QUIET) < 1e-9);
  const d = (wet: number, rain = 0, drizzle = 0) =>
    weatherGains(wx({ wet, rain, drizzle }), makeWeatherGains()).dripRate;
  assert.equal(d(1, 1), 0);
  assert.equal(d(1, 0, 1), 0);
  assert.ok(d(1) > d(0.5) && d(0.5) > d(0.1) && d(0) === 0);
});

test('weatherGains: drizzle hisses on water; garbage inputs stay finite', () => {
  const g = weatherGains(wx({ drizzle: 1 }), makeWeatherGains());
  assert.ok(g.drizzle > 0 && g.canvas === 0);
  const dz = (d: number) => weatherGains(wx({ drizzle: d }), makeWeatherGains()).drizzle;
  assert.ok(dz(0.1) < dz(0.4) && dz(0.4) < dz(0.9));
  const bad = weatherGains(wx({ rain: NaN, drizzle: Infinity, wet: -3, near: NaN, night: NaN }), makeWeatherGains());
  for (const v of Object.values(bad)) assert.ok(Number.isFinite(v) && v >= 0);
});

test('thunderDelay: distance over the speed of sound', () => {
  assert.ok(Math.abs(thunderDelay(343) - 1) < 1e-9);
  assert.ok(thunderDelay(6000) > thunderDelay(600));
  assert.equal(thunderDelay(NaN), 0);
});

test('thunderMix: endpoints, monotonic, NaN-safe', () => {
  const o = { gain: 0, lp: 0, attack: 0 };
  assert.deepEqual(thunderMix(1000, o), { gain: 1, lp: 2800, attack: 0.15 });
  const far = thunderMix(6000, o);
  assert.ok(Math.abs(far.gain - 0.35) < 1e-9 && Math.abs(far.lp - 450) < 1e-6 && Math.abs(far.attack - 1.6) < 1e-9);
  let p = thunderMix(500, o);
  let [g, l, a] = [p.gain, p.lp, p.attack];
  for (let d = 600; d <= 7000; d += 100) {
    p = thunderMix(d, o);
    assert.ok(p.gain <= g && p.lp <= l && p.attack >= a);
    [g, l, a] = [p.gain, p.lp, p.attack];
  }
  for (const v of Object.values(thunderMix(NaN, o))) assert.ok(Number.isFinite(v));
});

test('sailNear: 1 beside the boat, 0 far away', () => {
  assert.equal(sailNear(0), 1);
  assert.equal(sailNear(50), 0);
  assert.ok(sailNear(7) > 0 && sailNear(7) < 1);
});

test('thud and knock gain: silent when soft, rising, capped', () => {
  assert.equal(thudGain(0), 0);
  assert.equal(thudGain(0.8), 0);
  assert.equal(thudGain(NaN), 0);
  assert.ok(thudGain(2) > 0 && thudGain(2) < thudGain(3));
  assert.equal(thudGain(4), THUD_MAX_GAIN);
  assert.equal(thudGain(20), THUD_MAX_GAIN);
  assert.equal(knockGain(10), KNOCK_MAX_GAIN);
  assert.ok(knockGain(2) < thudGain(2));
});
