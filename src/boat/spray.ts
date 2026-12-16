// Bow spray: the stem slicing the water throws fine droplets out to both sides; landing off a wave throws a sheet.
import type { Scene } from 'three';
import { waveHeight } from '../ocean/waves.ts';
import { createSpray } from '../wildlife/kit.ts';
import { MAX_SPEED, type BoatState } from './physics.ts';

/** Spawn point each side of the stem (boat space, m): just outside the hull at the waterline. */
const BOW_Z = -1.85,
  BOW_X = 0.42,
  /** Droplets per second per side at full speed; landing sheet = DROP_N * level per side. */
  RATE = 70,
  DROP_N = 34;

export interface BowSpray {
  /** Anchor plop: a short crown of droplets at world (x, y, z). */
  plop(x: number, y: number, z: number): void;
  /** `drop` = 0..1 landing level this frame. */
  update(dt: number, boat: BoatState, drop: number, ox: number, oz: number): void;
}

export function createBowSpray(scene: Scene): BowSpray {
  let t = 0,
    credit = 0;
  const spray = createSpray(scene, 320, (x, z) => waveHeight(x, z, t)); // back in the sea: gone

  /** One droplet on `side` (±1): out sideways and up, carried forward with the boat. */
  function emit(b: BoatState, side: number, push: number): void {
    const fx = -Math.sin(b.yaw),
      fz = -Math.cos(b.yaw),
      nx = -fz * side, // outward (starboard for +1)
      nz = fx * side,
      along = Math.random() * 0.5; // spread a little aft along the hull flare
    const out = (0.6 + Math.random() * 1.4) * push,
      fwd = b.speed * (0.9 + Math.random() * 0.2) + 0.3 * push; // the boat's speed plus the bow's shove
    const x = b.x + fx * (-BOW_Z - along) + nx * (BOW_X + along * 0.25),
      z = b.z + fz * (-BOW_Z - along) + nz * (BOW_X + along * 0.25);
    spray.emit(
      x,
      waveHeight(x, z, t) + 0.02 + Math.random() * 0.08, // born on the water surface, not inside it
      z,
      fx * fwd + nx * out,
      (0.8 + Math.random() * 1.6) * push,
      fz * fwd + nz * out,
      0.45 + Math.random() * 0.4,
      0.022 + Math.random() * 0.03,
      9.8,
    );
  }
  return {
    plop(x, y, z) {
      for (let i = 0; i < 30; i++) {
        const a = Math.random() * Math.PI * 2,
          out = 0.4 + Math.random() * 1.1;
        spray.emit(
          x + Math.cos(a) * 0.05,
          y + 0.02,
          z + Math.sin(a) * 0.05,
          Math.cos(a) * out,
          1.8 + Math.random() * 2,
          Math.sin(a) * out,
          0.5 + Math.random() * 0.4,
          0.022 + Math.random() * 0.03,
          9.8,
        );
      }
    },
    update(dt, b, drop, ox, oz) {
      t = b.t;
      const sp = Math.min(1, Math.abs(b.speed) / MAX_SPEED),
        // none until the boat has real way on (~a third of max), then rising with speed
        way = Math.max(0, (sp - 0.3) / 0.7);
      // bow wave: a light trickle, a bit more while the bow dips; big bursts only come from `drop` (which has a sound)
      credit += dt * RATE * way * way * (0.25 + Math.min(0.35, Math.max(0, -b.pitchV)));
      for (; credit >= 1; credit--) emit(b, Math.random() < 0.5 ? -1 : 1, 0.5 + sp);
      if (drop > 0) {
        const n = Math.round(DROP_N * 1.3 * drop); // at rest (drop ~0.02-0.1): a few drops
        for (let i = 0; i < n; i++) {
          emit(b, 1, 0.8 + drop * 1.4);
          emit(b, -1, 0.8 + drop * 1.4);
        }
      }
      spray.update(dt, ox, oz);
    },
  };
}
