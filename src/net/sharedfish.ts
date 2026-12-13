// Fish first catch and global counts over the wire: every landed fish queued in the outbox, the server's per-species view fetched.
import { parseCatchAck, parseFishRes, type FishRes, type WireFish } from '../shared/fish.ts';
import { transient } from './shared.ts';
import type { Online } from './online.ts';
import type { Outbox } from './outbox.ts';

export const CATCH_KIND = 'catch';
const DAY_MS = 86_400_000;

/** A client-made catch id (`c` + 20 base-36 chars). */
export function newCatchId(rng: () => number = Math.random): string {
  let s = 'c';
  for (let i = 0; i < 20; i++) s += Math.floor(rng() * 36).toString(36);
  return s;
}

/** Queue a landed fish (kept or released). `at` is world time in ms: the server judges the conditions then. */
export const postCatch = (outbox: Outbox, id: string, species: string, size: number, at: number): void =>
  outbox.enqueue(CATCH_KIND, id, { id, species, size, at });

/** `ack` is null when the server refused the catch for good (nothing to show). */
export function handleCatches(
  outbox: Outbox,
  online: Pick<Online, 'api'>,
  onResult: (id: string, species: string, ack: { first: boolean; count: number } | null) => void,
): void {
  outbox.setHandler(CATCH_KIND, async (payload) => {
    const p = payload as { id?: unknown; species?: unknown } | null;
    if (typeof p?.id !== 'string' || typeof p.species !== 'string') return 'drop';
    const r = await online.api('POST', '/v1/catches', payload);
    if (!r || (!r.ok && transient(r.status))) return 'retry';
    // 409 (id taken), 422 (not biting then, bad size): final, the local log is unaffected
    if (!r.ok) return 'drop';
    onResult(p.id, p.species, parseCatchAck(r.data));
    return 'ok';
  });
}

export async function fetchFish(online: Pick<Online, 'api'>): Promise<FishRes | null> {
  const r = await online.api('GET', '/v1/fish');
  return r?.ok ? parseFishRes(r.data) : null;
}

/** The world's view by species id (the log reads it). */
export type WorldFish = Map<string, WireFish>;

/** Replaces the map with a fetch (the server is the truth). */
export function mergeFish(world: WorldFish, res: FishRes): void {
  world.clear();
  for (const f of res.fish) world.set(f.id, f);
}

/** Folds an ack in without a fetch: your first becomes the species' first; the count follows. A species not known yet waits for a fetch. */
export function applyAck(
  world: WorldFish,
  species: string,
  ack: { first: boolean; count: number },
  me: string,
  at: number,
): void {
  const f = world.get(species);
  if (ack.first)
    world.set(species, {
      id: species,
      count: ack.count,
      first: { by: me, at: Math.floor(at / DAY_MS) * DAY_MS },
      you: true,
    });
  else if (f) world.set(species, { ...f, count: ack.count });
}

/** Where an ack's "you're the first" goes: onto the card still showing that very catch, else a banner. */
export const firstNoteTarget = (shownCatchId: string | null, ackId: string): 'card' | 'banner' =>
  shownCatchId !== null && shownCatchId === ackId ? 'card' : 'banner';
