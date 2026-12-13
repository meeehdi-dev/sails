// Cairns over the wire: own stones queued in the outbox, the server's stack fetched per cairn.
import { expandCairn, type OwnStones, type RemoteStone } from '../cairns/store.ts';
import { parseCairnRes, TWICE_ERROR } from '../shared/cairns.ts';
import { transient } from './shared.ts';
import type { Online } from './online.ts';
import type { Outbox } from './outbox.ts';

export const CAIRN_KIND = 'cairn';

/** Queue a stone; the server decides its place in the stack. */
export const postStone = (outbox: Outbox, cairnId: string, stoneId: string): void =>
  outbox.enqueue(CAIRN_KIND, stoneId, { cairnId, id: stoneId });

/** Queue every saved own stone again: those the server acknowledged were removed from the save, so these are the unacknowledged ones. */
export function requeueStones(outbox: Outbox, own: OwnStones): void {
  for (const [cairnId, list] of own) for (const o of list) postStone(outbox, cairnId, o.id);
}

/** What the server said about a queued stone: taken, refused because you placed the last one, or refused for another reason (422, id clash). */
export type StoneResult = 'ok' | 'twice' | 'refused';

export function handleStones(
  outbox: Outbox,
  online: Pick<Online, 'api'>,
  onResult: (cairnId: string, stoneId: string, result: StoneResult) => void,
): void {
  outbox.setHandler(CAIRN_KIND, async (payload) => {
    const p = payload as { cairnId?: unknown; id?: unknown } | null;
    if (typeof p?.cairnId !== 'string' || typeof p.id !== 'string') return 'drop';
    const r = await online.api('POST', `/v1/cairns/${encodeURIComponent(p.cairnId)}/stones`, { id: p.id });
    if (!r) return 'retry';
    if (r.ok) {
      onResult(p.cairnId, p.id, 'ok');
      return 'ok';
    }
    if (transient(r.status)) return 'retry';
    onResult(p.cairnId, p.id, r.error === TWICE_ERROR ? 'twice' : 'refused');
    return 'drop';
  });
}

/** The server's stack as stones, oldest first: `total - named` older ones come unnamed (by ''), the newest keep names and days. */
export async function fetchCairn(online: Pick<Online, 'api'>, cairnId: string): Promise<RemoteStone[] | null> {
  const r = await online.api('GET', `/v1/cairns/${encodeURIComponent(cairnId)}`);
  const res = r?.ok ? parseCairnRes(r.data) : null;
  return res && expandCairn(res.total, res.stones);
}
