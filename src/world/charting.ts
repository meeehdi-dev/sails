// PURE charting events: a city light "sighted" (night, in range, its beam swept over you).
// Run it at a few Hz. It allocates only when an event fires.
import { islandsInCell, type IslandData } from './gen.ts';
import { LIGHT_RANGE_MAX, lightSeen, lighthousesNear, type Beacon } from './lighthouse.ts';
import type { ThemeId } from './themes.ts';

/** Longest light range (m): each beacon is only sighted within its own `range`, the distance render/beacons.ts draws it to. */
export const SIGHT_RANGE_M = LIGHT_RANGE_MAX;
/** A beam counts as seen when it points this squarely at you (the visible flash). */
const SEEN = 0.5;
/** `lampFade` (0..1) from which it is night enough to see a light (beams start fading in at 0.25). */
export const SIGHT_NIGHT = 0.5;
/** Least fog transmission exp(-d * fogExt) at which a light counts as visible (same formula as the glow sprite in render/beacons.ts). */
export const SIGHT_VISIBLE = 0.15;

const /** Longest stretch (s) one check looks back over; a flash (gain > SEEN) lasts 0.5-1 s depending on the beacon period, so 0.1 s steps cannot miss one. */
  MAX_LOOKBACK_S = 2,
  STEP_S = 0.1,
  ID_RE = /^(-?\d{1,9}),(-?\d{1,9}),(\d{1,3})$/;

export interface ChartEvent {
  kind: 'sighted';
  /** Island id. */
  id: string;
  city: boolean;
  x: number;
  z: number;
}

/** Did the beam sweep over (x, z) at any moment in [t0, t1]? */
export function seenBetween(b: Beacon, t0: number, t1: number, x: number, z: number): boolean {
  for (let t = Math.max(t0, t1 - MAX_LOOKBACK_S); t < t1; t += STEP_S) if (lightSeen(b, t, x, z) > SEEN) return true;
  return lightSeen(b, t1, x, z) > SEEN;
}

/** The island with this id on this seed, or null for malformed / unknown ids. */
export function islandById(id: string, seed: number): IslandData | null {
  const m = ID_RE.exec(id);
  return m ? (islandsInCell(Number(m[1]), Number(m[2]), seed).find((i) => i.id === id) ?? null) : null;
}

export interface Charting {
  /** Ids already charted (no event fires for them again); `sighted` also holds visited cities. */
  reset(sighted: Iterable<string>): void;
  /** Returns a reused array of new events (valid until the next call). */
  update(
    x: number,
    z: number,
    worldSec: number,
    night: number,
    seed: number,
    force?: ThemeId | null,
    /** Light extinction per metre: `G.uFogDens * lightFogK` (0 = clear air). */
    fogExt?: number,
  ): readonly ChartEvent[];
}

export function createCharting(): Charting {
  const sighted = new Set<string>(),
    events: ChartEvent[] = [],
    beacons: Beacon[] = [];
  let lastT = NaN;
  return {
    reset(s) {
      sighted.clear();
      for (const id of s) sighted.add(id);
      lastT = NaN;
    },
    update(x, z, worldSec, night, seed, force = null, fogExt = 0) {
      events.length = 0;
      const t0 = Number.isFinite(lastT) ? lastT : worldSec;
      lastT = worldSec;
      if (night >= SIGHT_NIGHT) {
        lighthousesNear(x, z, SIGHT_RANGE_M, seed, beacons, force);
        for (let i = 0; i < beacons.length; i++) {
          const b = beacons[i]!;
          if (sighted.has(b.id) || Math.hypot(b.x - x, b.z - z) > b.range) continue;
          if (Math.exp(-Math.hypot(b.x - x, b.z - z) * fogExt) < SIGHT_VISIBLE) continue; // lost in the fog

          if (!seenBetween(b, t0, worldSec, x, z)) continue;
          sighted.add(b.id);
          events.push({ kind: 'sighted', id: b.id, city: true, x: b.x, z: b.z });
        }
      }
      return events;
    },
  };
}
