// Wildlife: loads the models lazily, schedules events (spawn.ts), runs the actors (actors.ts) and emits sound/music events.
import type { Scene } from 'three';
import { catalog } from '../assets/catalog.ts';
import { createInstanced, loadModel, type LoadedModel } from '../render/models.ts';
import { markShadow } from '../render/toon.ts';
import type { Quality } from '../settings.ts';
import { islandsNear, type IslandData } from '../world/gen.ts';
import type { NearestIsland } from '../world/state.ts';
import { WORLD_SPAWN } from '../world/state.ts';
import { fishSchool, dolphinPod, storkCrossing, swimmerPass, whaleCruise, type Res } from './actors.ts';
import {
  bindPoseModel,
  createPool,
  createSpray,
  type Actor,
  type Pool,
  type Ctx,
  type EventType,
  type Spray,
  type WildlifeEvent,
} from './kit.ts';
import type { ThemeId } from '../world/themes.ts';
import { createPerched } from './perched.ts';
import { createFlying } from './flying.ts';
import { FLOCK_POOL, type FlockSite } from './flock.ts';
import { CAPS, createScheduler, makeActive, rollPod, rollSchool, SPECIES, type Species } from './spawn.ts';

export type { WildlifeEvent } from './kit.ts';

export interface WildlifeOpts {
  /** Nearest island to a WORLD point (src/world/query.ts); false when none is close. */
  nearestIsland: (x: number, z: number, out: NearestIsland) => boolean;
  /** Debug (`?wildlife=`): spawn this species right away, close to the boat. */
  force?: Species | null;
  /** Debug: seconds of simulation fast-forwarded right after a forced spawn. */
  warm: number;
  /** Debug rate multiplier (1 = normal). */
  rate?: number;
  rng?: () => number;
  /** World seed (the resting gulls are a function of island + seed). */
  getSeed: () => number;
  /** Debug `?city=` theme override (decides which islands have palms). */
  cityTheme?: ThemeId | null;
  /** Debug (`?wildlife=flock`): start the stork escort visit right away. */
  forceEscort?: boolean;
}

export interface BoatState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
}
export interface Origin2 {
  x: number;
  z: number;
}

export interface Wildlife {
  update(dt: number, time: number, boat: BoatState, hour: number, origin: Origin2, quality: Quality): void;
  /** Subscribe to events (world coordinates; the event object is reused). Returns an unsubscribe function. */
  onEvent(cb: (e: WildlifeEvent) => void): () => void;
  /** A point seabirds circle by day (a floating bottle), or null. */
  setOrbit(site: FlockSite | null, warm?: boolean): void;
  /** Live stats for the debug UI / perf notes. */
  stats(): { actors: number; mixers: number; fishInstances: number; storks: number };
  dispose(): void;
}

const url = (id: string): string => catalog.models[id]?.url ?? `/assets/models/${id}.glb`;
const FISH_IDS = ['fish-clown', 'fish-sword', 'fish-butterfly'] as const;
const GULL_IDS = ['gull-a', 'gull-b'] as const;
const FISH_CAP = 16 * 3; // per species pool (3 schools of 16 at most)
const GULL_CAP = 48; // per model: perched gulls of every island near the boat

export function createWildlife(scene: Scene, opts: WildlifeOpts): Wildlife {
  const rng = opts.rng ?? Math.random;
  const sched = createScheduler(rng, opts.rate ?? 1);
  const spray: Spray = createSpray(scene);
  const res: Res = { scene, fish: [] };
  const ready = Object.fromEntries(SPECIES.map((s) => [s, false])) as Record<Species, boolean>;
  const listeners: ((e: WildlifeEvent) => void)[] = [];
  const ev: WildlifeEvent = { type: 'splash', x: 0, y: 0, z: 0, size: 0 };
  const actors: Actor[] = [];
  const active = makeActive();
  const isl = {
    dist: 0,
    shoreX: 0,
    shoreZ: 0,
    centerX: 0,
    centerZ: 0,
    radius: 0,
    hasTrees: false,
    treesX: 0,
    treesZ: 0,
  } satisfies NearestIsland;
  const pools: { dispose(): void }[] = [];
  const gullPools: Pool[] = [];
  const seedIslands = (x: number, z: number, radius: number, out: IslandData[]): void => {
    islandsNear(x, z, radius, opts.getSeed(), out, WORLD_SPAWN);
  };
  const perched = createPerched(gullPools, seedIslands, opts.getSeed, opts.cityTheme ?? null);
  const flyPool: Pool[] = [];
  const flying = createFlying(flyPool, seedIslands, opts.getSeed);
  let alive = true,
    forced = opts.force ?? null,
    warmUp = false;

  const ctx: Ctx = {
    dt: 0,
    T: 0,
    ox: 0,
    oz: 0,
    hour: 12,
    bx: 0,
    bz: 0,
    yaw: 0,
    speed: 0,
    fx: 0,
    fz: -1,
    rx: 1,
    rz: 0,
    spray,
    emit(type: EventType, x: number, y: number, z: number, size: number) {
      ev.type = type;
      ev.x = x;
      ev.y = y;
      ev.z = z;
      ev.size = size;
      for (const cb of listeners) cb(ev);
    },
  };

  // Lazy load: nothing blocks; species become `ready` as their GLBs arrive.
  const load = async (id: string): Promise<LoadedModel | null> => {
    try {
      return await loadModel(url(id));
    } catch (e) {
      console.warn('wildlife: failed to load', id, e);
      return null;
    }
  };
  void (async () => {
    const fish = await Promise.all(FISH_IDS.map(load));
    if (!alive) return;
    for (const m of fish) {
      if (!m) continue;
      // bind-pose copy + the WIGGLE effect: cheap, no skinning. Fish are 0.5 m long (z), scaled up a bit in the pose.
      const set = createInstanced(bindPoseModel(m), FISH_CAP, { outline: 0.012, wiggle: { freq: 9, amp: 0.1 } });
      const pool = createPool(set);
      scene.add(set.root);
      pools.push(set);
      res.fish.push(pool);
    }
    ready.fish = res.fish.length > 0;
    const gulls = await Promise.all(GULL_IDS.map(load));
    if (!alive) return;
    for (const m of gulls) {
      if (!m) continue;
      const set = createInstanced(m, GULL_CAP, { outline: 0.012 }); // static model: resting, no FLAP
      markShadow(set.root, true);
      scene.add(set.root);
      pools.push(set);
      gullPools.push(createPool(set));
    }
    const [dolphin, stork, manta, shark, whale] = await Promise.all(
      ['dolphin', 'stork', 'manta', 'shark', 'whale'].map(load),
    );
    if (!alive) return;
    if (dolphin) {
      res.dolphin = dolphin;
      ready.dolphins = true;
    }
    if (stork) {
      res.stork = stork;
      ready.stork = true;
      const morphClip = stork.animations.find((a) => a.name === 'storkFly_B');
      if (morphClip) {
        const set = createInstanced(stork, FLOCK_POOL, { outline: 0.03, morphClip });
        markShadow(set.root, true);
        scene.add(set.root);
        pools.push(set);
        flyPool.push(createPool(set));
        if (opts.forceEscort) {
          flying.forceEscort();
          warmUp = true;
        }
      }
    }
    if (manta) {
      res.manta = manta;
      ready.manta = true;
    }
    if (shark) {
      res.shark = shark;
      ready.shark = true;
    }
    if (whale) {
      res.whale = whale;
      ready.whale = true;
    }
  })();

  const animated = (): number => {
    let n = 0;
    for (const a of actors) n += a.animated;
    return n;
  };

  function spawn(sp: Species, near: boolean, q: Quality): void {
    const budget = CAPS[q].animated - animated();
    let a: Actor | null = null;
    switch (sp) {
      case 'fish':
        a = fishSchool(res, ctx, rollSchool(rng, q), near);
        break;
      case 'dolphins':
        a = dolphinPod(res, ctx, rollPod(rng, budget), near);
        break;
      case 'stork':
        a = storkCrossing(res, ctx, near);
        break;
      case 'manta':
      case 'shark':
        a = swimmerPass(res, ctx, sp, near);
        break;
      case 'whale':
        a = whaleCruise(res, ctx, near);
        break;
    }
    if (a) {
      actors.push(a);
      active[sp]++;
    }
  }

  function step(): void {
    const c = ctx;
    for (let i = actors.length - 1; i >= 0; i--) {
      const a = actors[i]!;
      if (a.update(c)) continue;
      a.dispose();
      active[a.kind]--;
      actors[i] = actors[actors.length - 1]!;
      actors.pop();
    }
    for (const p of res.fish) p.commit();
    for (const p of gullPools) p.commit();
    for (const p of flyPool) p.commit();
    spray.update(c.dt, c.ox, c.oz);
  }

  return {
    update(dt, time, boat, hour, origin, quality) {
      if (!alive) return;
      const c = ctx;
      c.dt = Math.min(dt, 0.1);
      c.T = time;
      c.ox = origin.x;
      c.oz = origin.z;
      c.hour = hour;
      c.bx = boat.x;
      c.bz = boat.z;
      c.yaw = boat.yaw;
      c.speed = boat.speed;
      c.fx = -Math.sin(boat.yaw);
      c.fz = -Math.cos(boat.yaw);
      c.rx = -c.fz;
      c.rz = c.fx;

      const near = opts.nearestIsland(boat.x, boat.z, isl);
      const islandDist = near ? isl.dist : Infinity;
      if (forced && ready[forced]) {
        // debug: spawn up close, then fast-forward so a still screenshot catches it mid-action
        spawn(forced, true, quality);
        forced = null;
        for (let k = 0; k < opts.warm * 10; k++) {
          c.dt = 0.1;
          c.T += 0.1;
          step();
        }
        c.dt = Math.min(dt, 0.1);
        c.T = time;
      } else if (!forced) {
        const sp = sched.tick(c.dt, { hour, quality, islandDist, active, animated: animated(), ready });
        if (sp) spawn(sp, false, quality);
      }

      if (warmUp && flyPool.length > 0) {
        // debug escort: fast-forward so it has arrived by the first still screenshot
        warmUp = false;
        for (let k = 0; k < opts.warm * 10; k++) {
          c.dt = 0.1;
          c.T += 0.1;
          flying.update(c, quality);
        }
        c.dt = Math.min(dt, 0.1);
        c.T = time;
      }
      perched.update(c);
      flying.update(c, quality);
      step();
    },
    onEvent(cb) {
      listeners.push(cb);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    setOrbit(site, warm = false) {
      flying.setOrbit(site);
      warmUp = warm && site !== null; // debug: fast-forward once the stork model has loaded
    },
    stats: () => ({
      actors: actors.length,
      mixers: animated(),
      fishInstances: res.fish.reduce((n, p) => n + p.set.count, 0),
      storks: flying.count(),
    }),
    dispose() {
      alive = false;
      perched.dispose();
      flying.dispose();
      for (const a of actors) a.dispose();
      actors.length = 0;
      for (const p of pools) p.dispose();
      spray.dispose();
      listeners.length = 0;
    },
  };
}
