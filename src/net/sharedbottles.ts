// Player bottles over the wire: throws and finds queued in the outbox, remote bottles fetched per area into a pool.
import { sanitizeBottle, type Bottle } from '../bottles/content.ts';
import { cellsParam, type CellRef } from '../shared/discoveries.ts';
import { parseBottlesRes, parseMine, type WireBottle } from '../shared/bottles.ts';
import { transient } from './shared.ts';
import type { Online } from './online.ts';
import type { Outbox } from './outbox.ts';

export const BOTTLE_KIND = 'bottle',
  BOTTLE_FOUND_KIND = 'bottle-found';

/** Queue a throw; an offline throw waits in the outbox. */
export const postBottle = (outbox: Outbox, id: string, phrases: readonly string[], x: number, z: number): void =>
  outbox.enqueue(BOTTLE_KIND, id, { id, phrases, x, z });

/** Queue the claim of a picked-up remote bottle. */
export const postFound = (outbox: Outbox, id: string): void => outbox.enqueue(BOTTLE_FOUND_KIND, id, { id });

export function handleBottles(
  outbox: Outbox,
  online: Pick<Online, 'api'>,
  onRefused: (status: number, error: string) => void,
): void {
  // 4xx other than the transient ones (daily cap, bad spot, taken first) are final: the local letter is unaffected
  outbox.setHandler(BOTTLE_KIND, async (payload) => {
    const r = await online.api('POST', '/v1/bottles', payload);
    if (r && !r.ok && !transient(r.status)) onRefused(r.status, r.error);
    return !r || (!r.ok && transient(r.status)) ? 'retry' : r.ok ? 'ok' : 'drop';
  });
  outbox.setHandler(BOTTLE_FOUND_KIND, async (payload) => {
    const id = (payload as { id?: unknown } | null)?.id;
    if (typeof id !== 'string') return 'drop';
    const r = await online.api('POST', `/v1/bottles/${encodeURIComponent(id)}/found`);
    return !r || (!r.ok && transient(r.status)) ? 'retry' : r.ok ? 'ok' : 'drop';
  });
}

export async function fetchBottles(
  online: Pick<Online, 'api'>,
  cells: readonly CellRef[],
): Promise<WireBottle[] | null> {
  const r = await online.api('GET', `/v1/bottles?cells=${cellsParam(cells)}`);
  return r?.ok ? parseBottlesRes(r.data) : null;
}

export async function fetchMine(
  online: Pick<Online, 'api'>,
): Promise<{ thrown: number; found: number; left: number } | null> {
  const r = await online.api('GET', '/v1/bottles/mine');
  return r?.ok ? parseMine(r.data) : null;
}

/** A fetched bottle ready to float: the Bottle plus where the server put it. */
export interface RemoteBottle {
  bottle: Bottle;
  x: number;
  z: number;
}

/** The new pool: fetched bottles that sanitize and whose id is not already picked up or floating (`skip`). Order kept. */
export function mergeRemote(fetched: readonly WireBottle[], skip: ReadonlySet<string>): RemoteBottle[] {
  const out: RemoteBottle[] = [];
  for (const w of fetched) {
    if (skip.has(w.id)) continue;
    const bottle = sanitizeBottle({
      id: w.id,
      kind: 'letter',
      source: 'remote',
      from: w.by,
      body: { phrases: w.phrases },
    });
    if (bottle) out.push({ bottle, x: w.x, z: w.z });
  }
  return out;
}

/** The nearest pooled bottle within `range` metres, or null (a bottle out of range is skipped, not moved). */
export function nearestRemote(pool: readonly RemoteBottle[], x: number, z: number, range: number): RemoteBottle | null {
  let best: RemoteBottle | null = null,
    bd = range;
  for (const r of pool) {
    const d = Math.hypot(r.x - x, r.z - z);
    if (d <= bd) {
      best = r;
      bd = d;
    }
  }
  return best;
}
