// Cairn rules on the server: a real city dock, idempotent stone ids, never two in a row by one player, a bounded read.
import { STONE_ID_RE, CAIRN_DETAIL_MAX, TWICE_ERROR, type CairnRes } from '../src/shared/cairns.ts';
import { findIsland } from '../src/shared/discoveries.ts';
import { dockTip } from '../src/world/dock.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import type { Db } from './db.ts';

type Fail = { ok: false; status: number; error: string };
const DAY_MS = 86_400_000;

/** A cairn exists for every city island with a dock. */
const known = (id: string): boolean =>
  findIsland(id, WORLD_SEED)?.city === true && dockTip(id, WORLD_SEED, null) !== null;

/** Retrying the same stone id by the same player returns its seq; another player's id is a conflict. */
export function placeStone(
  db: Db,
  playerId: string,
  cairnId: string,
  body: Record<string, unknown>,
  now: number,
): { ok: true; seq: number; isNew: boolean } | Fail {
  const id = body.id;
  if (typeof id !== 'string' || !STONE_ID_RE.test(id)) return { ok: false, status: 422, error: 'Bad stone id' };
  if (!known(cairnId)) return { ok: false, status: 422, error: 'Unknown cairn' };
  const prior = db.cairnStoneById(id);
  if (prior)
    return prior.playerId === playerId && prior.cairnId === cairnId
      ? { ok: true, seq: prior.seq, isNew: false }
      : { ok: false, status: 409, error: 'Id taken' };
  if (db.cairnLast(cairnId)?.playerId === playerId) return { ok: false, status: 409, error: TWICE_ERROR };
  const seq = db.insertCairnStone(cairnId, id, playerId, now);
  return seq === null ? { ok: false, status: 409, error: 'Id taken' } : { ok: true, seq, isNew: true };
}

/** The count and the newest CAIRN_DETAIL_MAX stones (day-rounded times, current names). */
export function cairnOf(db: Db, cairnId: string, me: string | null): { ok: true; body: CairnRes } | Fail {
  if (!known(cairnId)) return { ok: false, status: 404, error: 'Unknown cairn' };
  const stones = db.cairnTail(cairnId, CAIRN_DETAIL_MAX).map((r) => ({
    id: r.stoneId,
    by: r.name,
    at: Math.floor(r.at / DAY_MS) * DAY_MS,
    you: r.playerId === me,
  }));
  return { ok: true, body: { total: db.cairnCount(cairnId), stones } };
}
