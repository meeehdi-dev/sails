/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityOf } from '../world/city.ts';
import { decorate } from '../world/decor.ts';
import { islandsInCell } from '../world/gen.ts';
import { ROCKET_S, burstsBetween, festiveLayout, newBurst, type Burst, type Layout } from '../world/festivelayout.ts';
import {
  FIREWORK_RANGE,
  MAX_SHELLS,
  MIX,
  burstCutoff,
  burstDelay,
  burstGain,
  burstPick,
  newShell,
} from './fireworkmix.ts';

function townLayout(): { lay: Layout; x: number; z: number } {
  for (let c = -30; c < 30; c++)
    for (const isle of islandsInCell(c, 4, 1234)) {
      if (!isle.city) continue;
      const decor = decorate(isle, 1234, 'celtic'),
        city = cityOf(isle, 1234, decor, 'celtic');
      if (city) return { lay: festiveLayout(isle, 1234, city, decor), x: isle.x, z: isle.z };
    }
  throw new Error('no city');
}
const pool = (): Burst[] => Array.from({ length: 256 }, newBurst);

test('burst schedule: deterministic, windows tile without gaps or repeats', () => {
  const { lay, x, z } = townLayout(),
    a = pool(),
    b = pool(),
    c = pool();
  const all = burstsBetween(lay, x, z, 1000, 1240, a);
  assert.ok(all >= 4, 'at least a few bursts in 4 minutes');
  assert.equal(burstsBetween(lay, x, z, 1000, 1240, b), all);
  assert.deepEqual(a.slice(0, all), b.slice(0, all));
  const n1 = burstsBetween(lay, x, z, 1000, 1100, c);
  const n2 = burstsBetween(lay, x, z, 1100, 1240, c, n1);
  assert.equal(n2, all); // returns the new total
  for (let i = 0; i < all; i++) assert.ok(a[i]!.t >= 1000 && a[i]!.t < 1240);
});

test('burst schedule matches the shader: rocket bursts ROCKET_S into its loop', () => {
  const { lay, x, z } = townLayout(),
    out = pool(),
    n = burstsBetween(lay, x, z, 0, 600, out);
  const rockets: [number, number][] = [];
  for (let i = 0; i < lay.n; i++) {
    const o = i * 16;
    if (lay.data[o + 7] === 5 && lay.data[o + 11]! > 0.5) rockets.push([lay.data[o + 8]!, lay.data[o + 9]!]);
  }
  for (let i = 0; i < n; i++) {
    const t = out[i]!.t;
    assert.ok(
      rockets.some(([ph, per]) => {
        const l = (((t / per + ph) % 1) + 1) % 1;
        return Math.abs(l * per - ROCKET_S) < 1e-6;
      }),
    );
  }
});

test('burst sound: delay, falloff and filtering follow distance', () => {
  assert.ok(Math.abs(burstDelay(343) - 1) < 1e-9);
  assert.ok(burstGain(300) > burstGain(800) && burstGain(800) > burstGain(1400));
  assert.equal(burstGain(FIREWORK_RANGE), 0);
  const near = burstGain(150);
  assert.equal(near, burstGain(200));
  assert.ok(Math.abs(near - MIX.level) < 1e-9);
  assert.ok(Math.abs(burstGain(400) - MIX.level / 2) < 1e-9);
  for (let d = MIX.refDist; d < 1500; d += 50) assert.ok(burstGain(d + 50) < burstGain(d));
  assert.ok(burstCutoff(300) > burstCutoff(1400));
  for (let d = 0; d < 3000; d += 50) assert.ok(burstCutoff(d + 50) <= burstCutoff(d));
  assert.equal(burstCutoff(1e6), 350);
});

test('burst cluster: deterministic, bounded, crackle chance as configured', () => {
  const a = Array.from({ length: MAX_SHELLS }, newShell),
    b = Array.from({ length: MAX_SHELLS }, newShell);
  let multi = 0,
    crackles = 0;
  const N = 4000;
  for (let key = 1; key <= N; key++) {
    const k = Math.imul(key, 2654435761) >>> 0,
      pa = burstPick(k, a),
      pb = burstPick(k, b);
    assert.deepEqual(pa, pb);
    assert.deepEqual(a.slice(0, pa.n), b.slice(0, pb.n));
    assert.ok(pa.n >= 1 && pa.n <= MAX_SHELLS);
    assert.equal(a[0]!.dt, 0);
    for (let i = 0; i < pa.n; i++) {
      const s = a[i]!;
      assert.ok(s.rate >= MIX.rateMin && s.rate <= MIX.rateMax && s.gain > 0 && s.gain <= 1);
      if (i > 0) assert.ok(s.dt > a[i - 1]!.dt - 1e-9 && s.dt <= MIX.spanMax + 1e-9);
    }
    if (pa.n > 1) {
      multi++;
      assert.ok(a[pa.n - 1]!.dt >= MIX.spanMin - 1e-9);
    }
    if (pa.crackle) {
      crackles++;
      assert.ok(pa.crackleAt > a[pa.n - 1]!.dt);
    }
  }
  assert.ok(Math.abs(multi / N - (1 - MIX.singleChance)) < 0.04);
  assert.ok(Math.abs(crackles / N - MIX.crackleChance) < 0.04);
});
