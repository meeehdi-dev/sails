// Lanterns over the wire: own releases queued in the outbox, remote lanterns fetched per area and merged with ours.
import { nightOf } from '../lanterns/drift.ts';
import { WORLD_EPOCH_MS } from '../world/clock.ts';
import type { Lantern } from '../lanterns/store.ts';
import { cellsParam, type CellRef } from '../shared/discoveries.ts';
import { parseLanternAck, parseLanternsRes } from '../shared/lanterns.ts';
import { transient } from './shared.ts';
import type { Online } from './online.ts';
import type { Outbox } from './outbox.ts';

export const LANTERN_KIND = 'lantern';

/** Queue a release; the server picks the time and seed. */
export const postLantern = (outbox: Outbox, l: Lantern, cityId: string): void =>
  outbox.enqueue(LANTERN_KIND, l.id, {
    id: l.id,
    cityId,
    x: l.x,
    z: l.z,
    heading: l.heading,
    night: nightOf((l.releasedAtMs - WORLD_EPOCH_MS) / 1000),
  });

export function handleLanterns(
  outbox: Outbox,
  online: Pick<Online, 'api'>,
  onAck: (id: string, releasedAtMs: number, seed: number) => void,
): void {
  outbox.setHandler(LANTERN_KIND, async (payload) => {
    const r = await online.api('POST', '/v1/lanterns', payload);
    if (!r) return 'retry';
    if (r.ok) {
      const a = parseLanternAck(r.data);
      const id = (payload as { id?: unknown } | null)?.id;
      if (a && typeof id === 'string') onAck(id, a.releasedAtMs, a.seed);
      return 'ok';
    }
    // 422 (day, no dock) and 409 (already released tonight) are final: the local lantern stays as a private one
    return transient(r.status) ? 'retry' : 'drop';
  });
}

export async function fetchLanterns(online: Pick<Online, 'api'>, cells: readonly CellRef[]): Promise<Lantern[] | null> {
  const r = await online.api('GET', `/v1/lanterns?cells=${cellsParam(cells)}`);
  return r?.ok ? parseLanternsRes(r.data).map((l) => ({ ...l, by: l.you ? null : l.by })) : null;
}

/** Own lanterns first, then remote ones whose id is not already ours (a released lantern comes back from the server), capped. */
export function mergeLanterns(own: readonly Lantern[], remote: readonly Lantern[], cap: number): Lantern[] {
  const out = own.slice(0, cap);
  const ids = new Set(out.map((l) => l.id));
  for (const l of remote) if (out.length < cap && !ids.has(l.id)) out.push(l);
  return out;
}
