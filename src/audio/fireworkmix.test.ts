/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityOf } from '../world/city.ts';
import { decorate } from '../world/decor.ts';
import { islandsInCell } from '../world/gen.ts';
import { ROCKET_S, burstsBetween, festiveLayout, newBurst, type Burst, type Layout } from '../world/festivelayout.ts';
import { FIREWORK_RANGE, PROFILES, burstCutoff, burstDelay, burstGain, burstPick } from './fireworkmix.ts';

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
  const p = PROFILES.E;
  assert.ok(Math.abs(burstDelay(343) - 1) < 1e-9);
  assert.ok(burstGain(p, 300) > burstGain(p, 800) && burstGain(p, 800) > burstGain(p, 1400));
  assert.equal(burstGain(p, FIREWORK_RANGE), 0);
  assert.ok(burstCutoff(p, 300) > burstCutoff(p, 1400));
  assert.ok(burstCutoff(p, 1e6) >= 350);
  const k = burstPick(p, 123456789, 6);
  assert.ok(k.variant >= 0 && k.variant < 6 && k.rate >= 0.92 && k.rate <= 1.08);
});
