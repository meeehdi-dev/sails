// PURE charting events: a city light "sighted" (night, in range, seen lit) and an island "passed" (shoreline within 300 m).
// Run it at a few Hz. It allocates only when an event fires or the boat moves far enough to refresh the island cache.
import { CELL, islandsInCell, islandsNear, type IslandData } from './gen.ts';
import { lightAt, lighthousesNear, type Beacon, type Characteristic } from './lighthouse.ts';
import { SHORE } from './shore.ts';
import type { ThemeId } from './themes.ts';

/** Shoreline distance (m) that counts as passing an island. */
export const PASS_M = 300;
/** Light glow range (m): keep in step with FAR_R in render/beacons.ts (the far-glow rule). */
export const SIGHT_RANGE_M = 2900;
/** `lampFade` (0..1) from which it is night enough to see a light (beams start fading in at 0.25). */
export const SIGHT_NIGHT = 0.5;

const REFRESH_M = 500,
  /** Longest stretch (s) one check looks back over; the shortest flash lasts 0.25 s, so 0.1 s steps cannot miss one. */
  MAX_LOOKBACK_S = 2,
  STEP_S = 0.1,
  ID_RE = /^(-?\d{1,9}),(-?\d{1,9}),(\d{1,3})$/;

export interface ChartEvent {
  kind: 'sighted' | 'passed';
  /** Island id. */
  id: string;
  city: boolean;
  x: number;
  z: number;
}

/** Was the light on at any moment in [t0, t1]? */
export function litBetween(c: Characteristic, t0: number, t1: number): boolean {
  for (let t = Math.max(t0, t1 - MAX_LOOKBACK_S); t < t1; t += STEP_S) if (lightAt(c, t)) return true;
  return lightAt(c, t1);
}

/** The island with this id on this seed, or null for malformed / unknown ids. */
export function islandById(id: string, seed: number): IslandData | null {
  const m = ID_RE.exec(id);
  return m ? (islandsInCell(Number(m[1]), Number(m[2]), seed).find((i) => i.id === id) ?? null) : null;
}

export interface Charting {
  /** Ids already charted (no event fires for them again); `sighted` also holds visited cities. */
  reset(sighted: Iterable<string>, passed: Iterable<string>): void;
  /** Returns a reused array of new events (valid until the next call). */
  update(
    x: number,
    z: number,
    worldSec: number,
    night: number,
    seed: number,
    force?: ThemeId | null,
  ): readonly ChartEvent[];
}

export function createCharting(): Charting {
  const sighted = new Set<string>(),
    passed = new Set<string>(),
    events: ChartEvent[] = [],
    beacons: Beacon[] = [],
    near: IslandData[] = [];
  let lastT = NaN,
    cacheX = NaN,
    cacheZ = NaN,
    cacheSeed = NaN;
  return {
    reset(s, p) {
      sighted.clear();
      passed.clear();
      for (const id of s) sighted.add(id);
      for (const id of p) passed.add(id);
      cacheSeed = NaN;
      lastT = NaN;
    },
    update(x, z, worldSec, night, seed, force = null) {
      events.length = 0;
      const t0 = Number.isFinite(lastT) ? lastT : worldSec;
      lastT = worldSec;
      if (night >= SIGHT_NIGHT) {
        lighthousesNear(x, z, SIGHT_RANGE_M, seed, beacons, force);
        for (let i = 0; i < beacons.length; i++) {
          const b = beacons[i]!;
          if (sighted.has(b.id) || Math.hypot(b.x - x, b.z - z) > Math.min(b.range, SIGHT_RANGE_M)) continue;
          if (!litBetween(b.char, t0, worldSec)) continue;
          sighted.add(b.id);
          events.push({ kind: 'sighted', id: b.id, city: true, x: b.x, z: b.z });
        }
      }
      if (seed !== cacheSeed || Math.hypot(x - cacheX, z - cacheZ) > REFRESH_M) {
        cacheSeed = seed;
        cacheX = x;
        cacheZ = z;
        islandsNear(x, z, REFRESH_M + PASS_M + CELL / 4, seed, near);
      }
      for (let i = 0; i < near.length; i++) {
        const o = near[i]!;
        if (passed.has(o.id) || Math.hypot(o.x - x, o.z - z) - o.r * SHORE > PASS_M) continue;
        passed.add(o.id);
        events.push({ kind: 'passed', id: o.id, city: o.city, x: o.x, z: o.z });
      }
      return events;
    },
  };
}
