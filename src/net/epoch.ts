// World epoch: the server's database id. A different one than the last seen means the server was wiped, so the saved position,
// cairn stones and identity are stale. Pure decision here; main.ts applies the reset.
import { CAIRNS_KEY, CACHE_KEY } from '../cairns/store.ts';
import { SAVE_KEY } from '../save.ts';
import { OUTBOX_KEY } from './outbox.ts';

export const EPOCH_KEY = 'sails:epoch';

export type EpochAction = 'none' | 'store' | 'reset';

/**
 * `seen` = the stored epoch, `server` = what /v1/time said (null: old server or offline).
 * `legacy` = this browser has a saved world or cairn data but never saw an epoch (a pre-epoch player): reset it once.
 */
export function epochAction(seen: string | null, server: string | null, legacy = false): EpochAction {
  if (server === null || server === seen) return 'none';
  return seen === null && !legacy ? 'store' : 'reset';
}

/** A saved world snapshot or any cairn key exists. */
export function hasOldState(storage: Storage | null = localStorage): boolean {
  try {
    if (!storage) return false;
    if (storage.getItem(CAIRNS_KEY) !== null || storage.getItem(CACHE_KEY) !== null) return true;
    const text = storage.getItem(SAVE_KEY);
    return text !== null && (JSON.parse(text) as { world?: unknown } | null)?.world != null;
  } catch {
    return false;
  }
}

export function readEpoch(storage: Storage | null = localStorage): string | null {
  try {
    return storage?.getItem(EPOCH_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeEpoch(epoch: string, storage: Storage | null = localStorage): void {
  try {
    storage?.setItem(EPOCH_KEY, epoch);
  } catch {
    // blocked storage: the reset would repeat each visit at worst
  }
}

/** Removes the cairn stones (own, cache, queued posts). */
export function clearStoneKeys(storage: Storage | null = localStorage): void {
  for (const k of [CAIRNS_KEY, CACHE_KEY, OUTBOX_KEY]) storage?.removeItem(k);
}

/** Removes the saved world, the cairn stones (own, cache, queued posts). Settings, plant and the profile name stay. */
export function clearWipedState(storage: Storage | null = localStorage): void {
  try {
    clearStoneKeys(storage);
    const text = storage?.getItem(SAVE_KEY);
    if (text) {
      const o = JSON.parse(text) as Record<string, unknown>;
      storage?.setItem(SAVE_KEY, JSON.stringify({ ...o, world: null }));
    }
  } catch {
    // blocked or corrupt storage: nothing to clear
  }
}
