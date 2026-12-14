// Per-player map record on the server: what the player saw or did, validated against the shared world generator.
// The server stamps time, hour and moon itself, so stamps cannot be forged and every client agrees on them.
import { VISIT_KINDS, type VisitKind } from '../src/shared/discoveries.ts';
import { findIsland } from '../src/shared/discoveries.ts';
import { beaconOf } from '../src/world/lighthouse.ts';
import { cityById } from '../src/world/atlas.ts';
import { worldClock, type WorldClock } from '../src/world/clock.ts';
import { festivalAt } from '../src/world/festival.ts';
import { secretById } from '../src/world/secrets.ts';
import { THEME_IDS, type ThemeId } from '../src/world/themes.ts';
import { WORLD_SEED } from '../src/world/state.ts';

export interface Target {
  x: number;
  z: number;
  /** Visits and passes also claim the island's first discovery. */
  claims: boolean;
}

const clockOf = (at: number): WorldClock => worldClock(at, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });

export const isVisitKind = (v: unknown): v is VisitKind => VISIT_KINDS.includes(v as VisitKind);

/** Where this record is, or null when the kind/key does not exist in the world (or a festival is not on tonight). */
export function targetOf(kind: VisitKind, key: unknown, now: number): Target | null {
  if (typeof key !== 'string') return null;
  if (kind === 'secret') {
    const s = secretById(key, WORLD_SEED);
    return s && { x: s.x, z: s.z, claims: false };
  }
  if (kind === 'festival') {
    const [theme, ...rest] = key.split(':');
    const id = rest.join(':');
    if (!THEME_IDS.includes(theme as ThemeId) || !id) return null;
    const c = cityById(id, WORLD_SEED, null);
    if (!c || c.theme !== theme || !festivalAt(clockOf(now).worldSec, []).includes(c.theme)) return null;
    return { x: c.x, z: c.z, claims: false };
  }
  const island = findIsland(key, WORLD_SEED);
  if (!island) return null;
  const ok =
    kind === 'visit'
      ? island.city
      : kind === 'pass'
        ? !island.city
        : island.city && beaconOf(island, WORLD_SEED) !== null;
  return ok ? { x: island.x, z: island.z, claims: kind !== 'sight' } : null;
}

export const stampOf = (now: number): { at: number; hour: number; moon: number } => {
  const w = clockOf(now);
  return { at: now, hour: Math.round(w.hour * 1000) / 1000, moon: Math.round(w.moon * 1000) / 1000 };
};
