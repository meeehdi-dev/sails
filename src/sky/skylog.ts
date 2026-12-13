// The player's found stars (global, local storage) and what follows from them: which constellation is current, masks, completion.
import { validateName } from '../shared/names.ts';
import type { SkyRes, WireDone } from '../shared/sky.ts';
import { readGlobal, writeGlobal } from '../store.ts';
import { WORLD_SEED } from '../world/state.ts';
import { WORLD_EPOCH_MS } from '../world/clock.ts';
import { constellation, starCount, TWINKLE_EVERY, type Constellation } from './constellations.ts';

export interface SkyFind {
  k: number;
  i: number;
  /** Epoch ms. */
  at: number;
  /** Who found it when it was someone else ('' when unknown); absent: you. */
  by?: string;
  /** Twinkle slot of the find when the server said (its `at` is only a day); else derive it from `at`. */
  slot?: number;
}
export interface SkyLog {
  finds: SkyFind[];
  /** Server summary of the finished constellations (in memory only; never saved). */
  done: WireDone[];
  /** The server's current constellation the last time we heard: a saved floor, so currentK never goes back past it. */
  floor: number;
}
export interface SkyView {
  c: Constellation;
  /** Bitmask of found stars. */
  mask: number;
}

const KEY = 'sails:sky',
  MAX_FINDS = 4000;

export function sanitizeSky(raw: unknown): SkyLog {
  const out: SkyLog = { finds: [], done: [], floor: 0 };
  const floor = (raw as { floor?: unknown } | null)?.floor;
  if (typeof floor === 'number' && Number.isInteger(floor) && floor >= 0 && floor <= 1e6) out.floor = floor;
  const list = (raw as { finds?: unknown } | null)?.finds;
  if (!Array.isArray(list)) return out;
  const seen = new Set<number>();
  for (const f of list as Partial<SkyFind>[]) {
    if (out.finds.length >= MAX_FINDS) break;
    if (!f || !Number.isInteger(f.k) || !Number.isInteger(f.i) || !Number.isFinite(f.at)) continue;
    const { k, i, at } = f as SkyFind;
    if (k < 0 || k > 1e6 || i < 0 || i >= starCount(k, WORLD_SEED) || seen.has(k * 32 + i)) continue;
    seen.add(k * 32 + i);
    const by = (f as { by?: unknown }).by;
    const slot = (f as { slot?: unknown }).slot;
    const row: SkyFind = typeof by === 'string' && (by === '' || validateName(by).ok) ? { k, i, at, by } : { k, i, at };
    if (typeof slot === 'number' && Number.isInteger(slot)) row.slot = slot;
    out.finds.push(row);
  }
  return out;
}
export const loadSky = (): SkyLog => readGlobal(KEY, sanitizeSky);
export const saveSky = (log: SkyLog): boolean => writeGlobal(KEY, { finds: log.finds, floor: log.floor });

/** Bitmask of found stars; `seed` clips stray bits (a find past the shape's last star). */
export function foundMask(log: SkyLog, k: number, seed: number): number {
  let m = 0;
  for (const f of log.finds) if (f.k === k) m |= 1 << f.i;
  return m & fullMask(k, seed);
}
const fullMask = (k: number, seed: number): number => 2 ** starCount(k, seed) - 1;

/** The constellation being worked on: the first one not yet complete. */
export function currentK(log: SkyLog, seed: number): number {
  let k = log.floor;
  while (foundMask(log, k, seed) === fullMask(k, seed)) k++;
  return k;
}
/** When constellation k was completed (its latest find), or null. */
export function completedAt(log: SkyLog, k: number, seed: number): number | null {
  if (foundMask(log, k, seed) !== fullMask(k, seed)) return null;
  let at = 0;
  for (const f of log.finds) if (f.k === k) at = Math.max(at, f.at);
  return at;
}
/** The twinkle slot a find belongs to (world ms / TWINKLE_EVERY). */
const slotOf = (f: SkyFind): number => f.slot ?? Math.floor((f.at - WORLD_EPOCH_MS) / (TWINKLE_EVERY * 1000));
/** The mask a slot's twinkle is judged against (the finds from before the slot), and whether the slot already has a find. */
export function slotState(log: SkyLog, k: number, seed: number, slot: number): { mask: number; used: boolean } {
  let m = 0,
    used = false;
  for (const f of log.finds)
    if (f.k === k)
      if (slotOf(f) >= slot) used = used || slotOf(f) === slot;
      else m |= 1 << f.i;
  return { mask: m & fullMask(k, seed), used };
}

/**
 * Folds the server's view in; the server is the truth. For every k up to its current one the log becomes what it says (finds it
 * never heard of are dropped, unless still in the outbox: `pending` holds k * 64 + i); a local find someone else made first becomes
 * theirs. Constellations older than the server's `completed` list are left alone. Returns the stars that appeared.
 */
export function mergeSky(
  log: SkyLog,
  res: SkyRes,
  seed: number,
  pending: ReadonlySet<number> = new Set(),
): { added: { k: number; i: number; by: string }[] } {
  const added: { k: number; i: number; by: string }[] = [];
  const have = new Map(log.finds.map((f) => [f.k * 64 + f.i, f]));
  const truth = new Map<number, { by: string | undefined; at: number; slot?: number }>(); // k * 64 + i; by undefined: you
  for (const f of res.found) truth.set(f.k * 64 + f.i, { by: f.you ? undefined : f.by, at: f.at, slot: f.slot });
  for (const d of res.completed)
    for (let i = 0; i < starCount(d.k, seed); i++) {
      const own = have.get(d.k * 64 + i);
      if (!truth.has(d.k * 64 + i)) truth.set(d.k * 64 + i, { by: own ? own.by : '', at: d.at });
    }
  const known = new Set([res.k, ...res.completed.map((d) => d.k)]);
  log.finds = log.finds.filter((f) => !known.has(f.k) || truth.has(f.k * 64 + f.i) || pending.has(f.k * 64 + f.i));
  for (const [key, t] of truth) {
    const k = Math.floor(key / 64),
      i = key % 64;
    if (i >= starCount(k, seed)) continue;
    const own = log.finds.find((f) => f.k === k && f.i === i);
    if (!own) {
      const f: SkyFind = t.by === undefined ? { k, i, at: t.at } : { k, i, at: t.at, by: t.by };
      if (t.slot !== undefined) f.slot = t.slot;
      log.finds.push(f);
      if (t.by !== undefined) added.push({ k, i, by: t.by });
    } else if (t.by !== undefined) {
      own.by = t.by;
      own.at = t.at;
      if (t.slot !== undefined) own.slot = t.slot;
    }
  }
  log.done = res.completed;
  log.floor = Math.max(log.floor, res.k);
  return { added };
}
export function addFind(log: SkyLog, k: number, i: number, at: number, seed: number): boolean {
  if (i < 0 || i >= starCount(k, seed) || (foundMask(log, k, seed) >> i) & 1) return false;
  log.finds.push({ k, i, at });
  return true;
}
/** Every constellation with at least one find, oldest first (allocates: call on change only). */
export function skyViews(log: SkyLog, seed: number): SkyView[] {
  const ks = [...new Set(log.finds.map((f) => f.k))].sort((a, b) => a - b);
  return ks.map((k) => ({ c: constellation(k, seed), mask: foundMask(log, k, seed) }));
}
/** `?debug&sky=<n>`: n stars found, filling constellations in order (never saved). */
export function demoSky(n: number, seed: number, now: number): SkyLog {
  const log: SkyLog = { finds: [], done: [], floor: 0 };
  let k = 0,
    left = Math.max(0, Math.floor(n));
  while (left > 0 && k < 50) {
    const take = Math.min(left, starCount(k, seed));
    for (let i = 0; i < take; i++) log.finds.push({ k, i, at: now - (n - left + i) * 3_600_000 });
    left -= take;
    k++;
  }
  return log;
}
