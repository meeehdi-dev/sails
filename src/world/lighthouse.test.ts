/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { perchSites } from '../wildlife/perch.ts';
import { cityOf } from './city.ts';
import { decorate } from './decor.ts';
import { islandsInCell, type IslandData } from './gen.ts';
import {
  LIGHTHOUSE_R,
  LIGHT_RANGE_MAX,
  LIGHT_RANGE_MIN,
  beaconOf,
  beamAzimuth,
  beamGain,
  kelvinRgb,
  lightSeen,
  lighthouseOf,
  lighthousesNear,
  type Beacon,
} from './lighthouse.ts';
import { SHORE } from './shore.ts';

const all = (seed: number, n: number, from = 0): IslandData[] => {
  const out: IslandData[] = [];
  for (let cz = from; cz < n; cz++) for (let cx = from; cx < n; cx++) out.push(...islandsInCell(cx, cz, seed));
  return out;
};

test('only cities have lighthouses; deterministic', () => {
  for (const i of all(5, 30)) {
    const lh = lighthouseOf(i, 5);
    assert.equal(lh !== null, i.city);
    assert.equal(beaconOf(i, 5) !== null, i.city);
    assert.deepEqual(beaconOf(i, 5), beaconOf(i, 5));
  }
});

test('on land, on the shore opposite the dock, clear of the dock', () => {
  let n = 0;
  for (let seed = 1; seed <= 6; seed++)
    for (const i of all(seed, 30).filter((o) => o.city)) {
      n++;
      const lh = lighthouseOf(i, seed)!,
        dock = decorate(i, seed).dock!;
      assert.ok(lh.y >= 0.6);
      const d = Math.hypot(lh.x - i.x, lh.z - i.z);
      assert.ok(d > i.r * SHORE * 0.35 && d < i.r * SHORE * 1.12, `${d}`);
      const da = Math.atan2(dock.z - i.z, dock.x - i.x),
        la = Math.atan2(lh.z - i.z, lh.x - i.x);
      const diff = Math.abs(Math.atan2(Math.sin(da - la), Math.cos(da - la)));
      assert.ok(diff > Math.PI - 0.8, `${diff}`);
      assert.ok(Math.hypot(lh.x - dock.x, lh.z - dock.z) > 40);
      assert.equal(lh.radius, LIGHTHOUSE_R);
    }
  assert.ok(n > 20);
});

test('beacons: warm-to-cool white, always turning every 10-20 s, range 1.3-1.7 km', () => {
  let n = 0,
    lo = Infinity,
    hi = 0;
  for (let seed = 1; seed <= 8; seed++)
    for (const i of all(seed, 30)) {
      const b = beaconOf(i, seed);
      if (!b) continue;
      n++;
      lo = Math.min(lo, b.kelvin);
      hi = Math.max(hi, b.kelvin);
      assert.ok(b.kelvin >= 2700 && b.kelvin <= 6000);
      assert.ok(b.period >= 10 && b.period <= 20, `${b.period}`);
      assert.ok(b.range >= LIGHT_RANGE_MIN && b.range <= LIGHT_RANGE_MAX);
      const a0 = beamAzimuth(b, 0),
        a1 = beamAzimuth(b, b.period / 4);
      assert.ok(Math.abs(a1 - a0 - Math.PI / 2) < 1e-9); // quarter turn in a quarter period
      assert.ok(Math.abs(Math.cos(beamAzimuth(b, b.period)) - Math.cos(a0)) < 1e-9);
    }
  assert.ok(n > 20 && lo < 3500 && hi > 5000);
});

test('light is seen only as the beam sweeps past, once per turn, and never beyond range', () => {
  const i = all(3, 30).find((o) => o.city)!,
    b = beaconOf(i, 3)!;
  const x = b.x + 900,
    z = b.z;
  let flashes = 0,
    prev = false,
    max = 0,
    min = 1;
  for (let t = 0; t < b.period * 4; t += 0.02) {
    const g = lightSeen(b, t, x, z),
      on = g > 0.5;
    if (on && !prev) flashes++;
    prev = on;
    max = Math.max(max, g);
    min = Math.min(min, g);
    assert.ok(Math.abs(g - lightSeen(b, t + b.period, x, z)) < 1e-6); // periodic
  }
  assert.ok(flashes >= 3 && flashes <= 5, `${flashes}`);
  assert.ok(max > 0.9 && min < 0.01);
  for (let t = 0; t < b.period; t += 0.05) assert.equal(lightSeen(b, t, b.x + b.range + 1, b.z), 0);
  // facing the viewer is the peak, facing away is dark
  const t0 = ((Math.atan2(0, 1) - b.phase) / (Math.PI * 2)) * b.period;
  assert.ok(beamGain(b, t0, x, z) > 0.999);
  assert.ok(beamGain(b, t0 + b.period / 2, x, z) < 1e-6);
});

test('kelvinRgb: warm is orange, cool is blue-white', () => {
  const w = kelvinRgb(2700),
    c = kelvinRgb(6000);
  assert.ok(w[0] > w[1] && w[1] > w[2]);
  assert.ok(c[2] > w[2] && c[2] > 0.9 && c[1] > 0.9);
});

test('lighthousesNear matches a brute-force scan and reuses the out array', () => {
  const out: Beacon[] = [];
  const got = lighthousesNear(1000, 1000, 3000, 7, out);
  assert.equal(got, out);
  const want = all(7, 14, -8)
    .map((i) => beaconOf(i, 7))
    .filter((b): b is Beacon => !!b && Math.hypot(b.x - 1000, b.z - 1000) <= 3000);
  const ids = (l: Beacon[]): string[] => l.map((b) => b.id).sort();
  assert.deepEqual(ids(out), ids(want));
  assert.ok(out.length > 0);
  lighthousesNear(1000, 1000, 10, 7, out);
  assert.ok(out.length <= 1);
});

test('lighthouse is clear of landmark, palms, cliff, dock and perches (many seeds)', () => {
  let n = 0;
  for (let seed = 1; seed <= 20; seed++)
    for (const i of all(seed, 30).filter((o) => o.city)) {
      const lh = lighthouseOf(i, seed);
      assert.ok(lh, `${i.id} seed ${seed}`);
      n++;
      const d = decorate(i, seed),
        c = cityOf(i, seed, d)!;
      assert.ok(Math.hypot(lh.x - c.landmark.x, lh.z - c.landmark.z) >= c.landmark.radius + lh.radius);
      for (const p of d.palms) assert.ok(Math.hypot(lh.x - p.x, lh.z - p.z) >= lh.radius + 1);
      if (d.cliff) assert.ok(Math.hypot(lh.x - d.cliff.x, lh.z - d.cliff.z) >= 9 * d.cliff.scale);
      for (const s of perchSites(i, seed)) assert.ok(Math.hypot(lh.x - s.x, lh.z - s.z) >= lh.radius);
    }
  assert.ok(n > 300);
});
