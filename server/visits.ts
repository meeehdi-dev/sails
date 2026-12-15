// Per-player map record on the server: what the player saw or did, validated against the shared world generator.
// The server stamps time, hour and moon itself, so stamps cannot be forged and every client agrees on them.
import { VISIT_KINDS, type VisitKind } from '../src/shared/discoveries.ts';
import { findIsland } from '../src/shared/discoveries.ts';
import { beaconOf } from '../src/world/lighthouse.ts';
import { cityById } from '../src/world/atlas.ts';
import { worldClock, type WorldClock } from '../src/world/clock.ts';
import { festivalAt } from '../src/world/festival.ts';
import { THEME_IDS, type ThemeId } from '../src/world/themes.ts';
import { poemOf } from '../src/poems/poem.ts';
import { poemPrereq, parsePoemKey } from '../src/poems/keys.ts';
import { WORLD_SEED } from '../src/world/state.ts';

export interface Target {
  x: number;
  z: number;
  /** Visits also claim the island's first discovery. */
  claims: boolean;
  /** Poem rows only: the key that must already be recorded. */
  prereq?: string | null;
}

const clockOf = (at: number): WorldClock => worldClock(at, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });

export const isVisitKind = (v: unknown): v is VisitKind => VISIT_KINDS.includes(v as VisitKind);

/** Where this record is, or null when the kind/key does not exist in the world (or a festival is not on tonight). */
export function targetOf(kind: VisitKind, key: unknown, now: number): Target | null {
  if (typeof key !== 'string') return null;
  if (kind === 'festival') {
    const [theme, ...rest] = key.split(':');
    const id = rest.join(':');
    if (!THEME_IDS.includes(theme as ThemeId) || !id) return null;
    const c = cityById(id, WORLD_SEED, null);
    if (!c || c.theme !== theme || !festivalAt(clockOf(now).worldSec, []).includes(c.theme)) return null;
    return { x: c.x, z: c.z, claims: false };
  }
  if (kind === 'poem') {
    const k = parsePoemKey(key);
    const f = k && poemOf(k.cityId, WORLD_SEED, null);
    if (!k || !f) return null;
    const prereq = poemPrereq(k, f.steps.length);
    if (k.part === 'h') return { x: f.city.x, z: f.city.z, claims: false, prereq };
    if (k.part === 'f') return { x: f.finale.x, z: f.finale.z, claims: false, prereq };
    const s = f.steps[k.part];
    return s ? { x: s.dest?.x ?? s.x, z: s.dest?.z ?? s.z, claims: false, prereq } : null;
  }
  const island = findIsland(key, WORLD_SEED);
  if (!island) return null;
  const ok = kind === 'visit' ? island.city : island.city && beaconOf(island, WORLD_SEED) !== null;
  return ok ? { x: island.x, z: island.z, claims: kind === 'visit' } : null;
}

export const stampOf = (now: number): { at: number; hour: number; moon: number } => {
  const w = clockOf(now);
  return { at: now, hour: Math.round(w.hour * 1000) / 1000, moon: Math.round(w.moon * 1000) / 1000 };
};
