// The drawer's data: every bottle the player picked up, kept globally (letters aren't tied to a seed), newest last. Sanitized, capped, never throws.
import { readGlobal, writeGlobal } from '../store.ts';
import { MAX_DATE } from '../discovered.ts';
import { sanitizeBottle, type Bottle } from './content.ts';

export const BOTTLES_KEY = 'sails:bottles';
const MAX_LOG = 200;

export interface Found {
  bottle: Bottle;
  at: number;
}

export function sanitizeLog(raw: unknown): Found[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Found[] = [];
  for (const o of raw as unknown[]) {
    if (typeof o !== 'object' || o === null) continue;
    const { bottle, at } = o as Record<string, unknown>;
    const b = sanitizeBottle(bottle);
    if (!b || seen.has(b.id) || typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > MAX_DATE) continue;
    seen.add(b.id);
    out.push({ bottle: b, at });
  }
  return out.slice(-MAX_LOG);
}

export const loadLog = (storage?: Storage | null): Found[] => readGlobal(BOTTLES_KEY, sanitizeLog, storage);

/** Appends once per bottle id; returns false if already there or the write failed. */
export function addFound(f: Found, storage?: Storage | null): boolean {
  const list = loadLog(storage);
  if (list.some((e) => e.bottle.id === f.bottle.id)) return false;
  return writeGlobal(BOTTLES_KEY, sanitizeLog([...list, f]), storage);
}
