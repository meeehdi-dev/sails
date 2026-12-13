// The player's found stars (global, local storage) and what follows from them: which constellation is current, masks, completion.
import { readGlobal, writeGlobal } from '../store.ts';
import { WORLD_SEED } from '../world/state.ts';
import { constellation, starCount, type Constellation } from './constellations.ts';

export interface SkyFind {
  k: number;
  i: number;
  /** Epoch ms. */
  at: number;
}
export interface SkyLog {
  finds: SkyFind[];
}
export interface SkyView {
  c: Constellation;
  /** Bitmask of found stars. */
  mask: number;
}

const KEY = 'sails:sky',
  MAX_FINDS = 4000;

export function sanitizeSky(raw: unknown): SkyLog {
  const out: SkyLog = { finds: [] };
  const list = (raw as { finds?: unknown } | null)?.finds;
  if (!Array.isArray(list)) return out;
  const seen = new Set<number>();
  for (const f of list as Partial<SkyFind>[]) {
    if (out.finds.length >= MAX_FINDS) break;
    if (!f || !Number.isInteger(f.k) || !Number.isInteger(f.i) || !Number.isFinite(f.at)) continue;
    const { k, i, at } = f as SkyFind;
    if (k < 0 || k > 1e6 || i < 0 || i >= starCount(k, WORLD_SEED) || seen.has(k * 32 + i)) continue;
    seen.add(k * 32 + i);
    out.finds.push({ k, i, at });
  }
  return out;
}
export const loadSky = (): SkyLog => readGlobal(KEY, sanitizeSky);
export const saveSky = (log: SkyLog): boolean => writeGlobal(KEY, log);

/** Bitmask of found stars; `seed` clips stray bits (a find past the shape's last star). */
export function foundMask(log: SkyLog, k: number, seed: number): number {
  let m = 0;
  for (const f of log.finds) if (f.k === k) m |= 1 << f.i;
  return m & fullMask(k, seed);
}
const fullMask = (k: number, seed: number): number => 2 ** starCount(k, seed) - 1;

/** The constellation being worked on: the first one not yet complete. */
export function currentK(log: SkyLog, seed: number): number {
  let k = 0;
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
  const log: SkyLog = { finds: [] };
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
