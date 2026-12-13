// Own lanterns in localStorage (global key, capped) and the night of the last release. Never throws.
import { readGlobal, writeGlobal } from '../store.ts';
import { LANTERN_LIFE_S, type LanternParams } from './drift.ts';

export const LANTERNS_KEY = 'sails:lanterns';
/** Own lanterns kept (the newest): 7 days of one per in-game night is 420. */
export const OWN_CAP = 420;

/** `by` is the releasing player's name, null for you. */
export interface Lantern extends LanternParams {
  by: string | null;
}
export interface LanternSave {
  lanterns: Lantern[];
  /** nightOf() of the last release, -1 for never. */
  night: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function sanitizeLanterns(raw: unknown, nowMs = Date.now()): LanternSave {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: Lantern[] = [];
  if (Array.isArray(o['lanterns']))
    for (const v of o['lanterns'] as unknown[]) {
      const l = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
      const x = num(l['x']),
        z = num(l['z']),
        heading = num(l['heading']),
        at = num(l['releasedAtMs']),
        seed = num(l['seed']);
      if (typeof l['id'] !== 'string' || l['id'].length > 40) continue;
      if (x === null || z === null || heading === null || at === null || seed === null) continue;
      if (at + LANTERN_LIFE_S * 1000 < nowMs) continue; // expired (world time tracks wall time to within the debug offset)
      out.push({ id: l['id'], x, z, heading, releasedAtMs: at, seed: Math.trunc(seed), by: null });
    }
  return { lanterns: out.slice(-OWN_CAP), night: Math.trunc(num(o['night']) ?? -1) };
}

export const loadLanterns = (storage?: Storage | null): LanternSave =>
  readGlobal(LANTERNS_KEY, sanitizeLanterns, storage);
export const saveLanterns = (s: LanternSave, storage?: Storage | null): boolean =>
  writeGlobal(LANTERNS_KEY, s, storage);
