// Resting gulls: for every island near the boat, the birds of perch.ts stand on the sand / palm crowns and idle (slow turns, a little bob).
// Positions are WORLD coordinates; every frame they are written as local = world - origin (floating origin). No FLAP effect: plain instance matrices.
import { Matrix4 } from 'three';
import type { IslandData } from '../world/gen.ts';
import { SHORE } from '../world/shore.ts';
import type { ThemeId } from '../world/themes.ts';
import { TAU, clamp, poseMatrix, rand, smooth, wrapPi, type Ctx, type Pool } from './kit.ts';
import { DESPAWN_RANGE, GULL_RANGE, perchSites } from './perch.ts';
import { isDay } from './spawn.ts';

export const GULL_SCALE = 1.5;
/** gull model feet are 0.257 m below its origin. */
const FEET = 0.257;
const REFRESH = 1,
  FADE = 2.5,
  CLOSE = 120,
  CALL_RANGE = 250;

interface Bird {
  pool: number;
  slot: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  to: number;
  turnIn: number;
  ph: number;
  call: number;
}
interface Flock {
  data: IslandData;
  birds: Bird[];
  grow: number;
  leaving: boolean;
}

export interface Perched {
  update(c: Ctx): void;
  /** Drop every bird (new world). */
  clear(): void;
  dispose(): void;
}

/** `pools`: one per gull model. `islandsNear` fills `out` with the live islands within `radius` of the shoreline reach of (x, z). */
export function createPerched(
  pools: Pool[],
  islandsNear: (x: number, z: number, radius: number, out: IslandData[]) => void,
  getSeed: () => number,
  force: ThemeId | null = null,
): Perched {
  const flocks = new Map<string, Flock>();
  const found: IslandData[] = [];
  const _m = new Matrix4();
  let seed = NaN,
    timer = 0,
    started = false;

  function free(f: Flock): void {
    for (const b of f.birds) pools[b.pool]!.free(b.slot);
  }

  function add(d: IslandData, grow: number): Flock {
    const birds: Bird[] = [];
    for (const s of perchSites(d, seed, force)) {
      const pool = Math.min(s.model, pools.length - 1),
        slot = pools[pool]!.alloc();
      if (slot < 0) continue;
      birds.push({
        pool,
        slot,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
        to: s.yaw,
        turnIn: 3 + s.phase * 20,
        ph: s.phase * TAU,
        call: 4 + s.phase * 20,
      });
    }
    return { data: d, birds, grow, leaving: false };
  }

  function refresh(c: Ctx): void {
    const s = getSeed();
    if (s !== seed) {
      clear();
      seed = s;
    }
    islandsNear(c.bx, c.bz, DESPAWN_RANGE, found);
    for (const f of flocks.values()) f.leaving = true;
    const first = flocks.size === 0 && !started;
    started = true;
    for (const d of found) {
      const key = `${d.x},${d.z}`,
        dist = Math.hypot(d.x - c.bx, d.z - c.bz) - d.r * SHORE;
      const f = flocks.get(key);
      if (f) {
        if (dist <= DESPAWN_RANGE) f.leaving = false;
      } else if (dist <= GULL_RANGE) flocks.set(key, add(d, first ? 1 : 0)); // the island you start next to is already populated
    }
  }

  function clear(): void {
    for (const f of flocks.values()) free(f);
    flocks.clear();
    started = false;
  }

  return {
    update(c) {
      if (pools.length === 0) return;
      timer -= c.dt;
      if (timer <= 0) {
        timer = REFRESH;
        refresh(c);
      }
      const day = isDay(c.hour);
      for (const [key, f] of flocks) {
        f.grow = clamp(f.grow + (f.leaving ? -c.dt : c.dt) / FADE, 0, 1);
        if (f.leaving && f.grow <= 0) {
          free(f);
          flocks.delete(key);
          continue;
        }
        const k = GULL_SCALE * smooth(0, 1, f.grow);
        for (const b of f.birds) {
          // idle: a slow turn now and then, a little bob and a nod
          if ((b.turnIn -= c.dt) <= 0) {
            b.turnIn = rand(6, 22);
            b.to = b.yaw + rand(0.5, 2.4) * (Math.random() < 0.5 ? -1 : 1);
          }
          b.yaw += wrapPi(b.to - b.yaw) * Math.min(1, c.dt * 2.5);
          const bob = Math.sin(c.T * 1.3 + b.ph) * 0.006 * k,
            nod = Math.sin(c.T * 0.9 + b.ph * 2) * 0.05;
          pools[b.pool]!.put(
            b.slot,
            poseMatrix(_m, b.x - c.ox, b.y + FEET * k + bob, b.z - c.oz, b.yaw, nod, 0, k),
            b.ph,
          );
          // calls: daytime only, 8-25 s apart, the cooldown runs faster when the boat is close
          const bd = Math.hypot(b.x - c.bx, b.z - c.bz);
          if (day && !f.leaving && f.grow >= 1) b.call -= c.dt * (bd < CLOSE ? 1.6 : 0.5);
          if (b.call <= 0) {
            b.call = rand(8, 25);
            if (day && bd < CALL_RANGE) c.emit('gullCall', b.x, b.y + FEET * k, b.z, 0.5);
          }
        }
      }
    },
    clear,
    dispose: clear,
  };
}
