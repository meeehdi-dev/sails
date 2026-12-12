// Discovered cities per world seed, under their own localStorage key (SaveData stays untouched). Never throws.
import { readSeeded, writeSeeded } from './store.ts';

export const DISCOVERED_KEY = 'sails:discovered';

/** `at`, `hour` and `moon` are null for legacy entries ("date unknown"). */
export interface DiscoveredEntry {
  id: string;
  at: number | null;
  hour: number | null;
  moon: number | null;
}

export interface DiscoverTime {
  at: number;
  hour: number;
  moon: number;
}

/** Largest valid JS Date, ms: anything above can't be formatted. */
export const MAX_DATE = 8.64e15;
const MAX_IDS = 2000,
  MAX_ID_LEN = 64;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const wrap = (v: unknown, m: number): number | null => (fin(v) ? (((Math.round(v * 1000) / 1000) % m) + m) % m : null);

function sanitizeEntry(raw: unknown): DiscoveredEntry | null {
  const o = typeof raw === 'string' ? { id: raw } : raw;
  if (typeof o !== 'object' || o === null) return null;
  const { id, at, hour, moon } = o as Record<string, unknown>;
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LEN) return null;
  const when = fin(at) && at >= 0 && at <= MAX_DATE ? at : null;
  return when === null
    ? { id, at: null, hour: null, moon: null }
    : { id, at: when, hour: wrap(hour, 24), moon: wrap(moon, 1) };
}

/** Accepts legacy string ids and entry objects (mixed); keeps order, drops junk and duplicate ids. */
export function sanitizeEntries(raw: unknown): DiscoveredEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DiscoveredEntry[] = [];
  for (const item of raw) {
    const e = sanitizeEntry(item);
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
    if (out.length >= MAX_IDS) break;
  }
  return out;
}

/** Cities discovered on this seed, in discovery order. */
export function loadDiscovered(seed: number, storage?: Storage | null): DiscoveredEntry[] {
  return readSeeded(DISCOVERED_KEY, seed, sanitizeEntries, storage);
}

/** Records and writes immediately; returns false if the write failed. */
export function markDiscovered(seed: number, id: string, when: DiscoverTime, storage?: Storage | null): boolean {
  const list = loadDiscovered(seed, storage);
  if (!list.some((e) => e.id === id) && list.length < MAX_IDS) list.push({ id, ...when });
  return writeSeeded(DISCOVERED_KEY, seed, sanitizeEntries(list), storage);
}
