// Shared constellations over the wire: own finds queued in the outbox, the server's view fetched (night, ~2 min).
import { parseSkyRes, SKY_TAKEN_ERROR, type SkyRes } from '../shared/sky.ts';
import { starCount } from '../sky/constellations.ts';
import type { SkyLog } from '../sky/skylog.ts';
import { transient } from './shared.ts';
import type { Online } from './online.ts';
import type { Outbox } from './outbox.ts';

export const SKY_KIND = 'sky';
const MAX_REQUEUE = 60;

/** Queue a find (`at` is when it happened: the server judges the twinkle at that time). */
export const postStar = (outbox: Outbox, k: number, i: number, at: number): void =>
  outbox.enqueue(SKY_KIND, `${k}:${i}`, { k, i, at });

/** Stars still waiting in the outbox, as k * 64 + i. */
export const pendingStars = (outbox: Outbox): Set<number> => {
  const out = new Set<number>();
  for (const e of outbox.entries()) {
    const p = e.kind === SKY_KIND ? (e.payload as { k?: unknown; i?: unknown } | null) : null;
    if (typeof p?.k === 'number' && typeof p.i === 'number') out.add(p.k * 64 + p.i);
  }
  return out;
};

/** Queue every own find again (finds made offline, or never acknowledged); the server ignores repeats of yours. */
export function requeueStars(outbox: Outbox, log: SkyLog, seed: number): void {
  const own = log.finds.filter((f) => f.by === undefined && f.k >= log.floor && f.i < starCount(f.k, seed));
  own.sort((a, b) => a.k - b.k || a.at - b.at);
  for (const f of own.slice(-MAX_REQUEUE)) postStar(outbox, f.k, f.i, f.at);
}

/** `taken`: someone else found it first (it shines all the same); `refused`: not twinkling, wrong constellation. */
export type StarResult = 'ok' | 'taken' | 'refused';

export function handleStars(
  outbox: Outbox,
  online: Pick<Online, 'api'>,
  onResult: (k: number, i: number, result: StarResult) => void,
): void {
  outbox.setHandler(SKY_KIND, async (payload) => {
    const p = payload as { k?: unknown; i?: unknown; at?: unknown } | null;
    if (typeof p?.k !== 'number' || typeof p.i !== 'number') return 'drop';
    const r = await online.api('POST', '/v1/sky/stars', { k: p.k, i: p.i, at: p.at });
    if (!r) return 'retry';
    if (r.ok) {
      onResult(p.k, p.i, 'ok');
      return 'ok';
    }
    if (transient(r.status)) return 'retry';
    onResult(p.k, p.i, r.status === 409 && r.error === SKY_TAKEN_ERROR ? 'taken' : 'refused');
    return 'drop';
  });
}

export async function fetchSky(online: Pick<Online, 'api'>): Promise<SkyRes | null> {
  const r = await online.api('GET', '/v1/sky');
  return r?.ok ? parseSkyRes(r.data) : null;
}
