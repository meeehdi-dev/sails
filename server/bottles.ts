// Player bottles on the server: phrase and position validation, the daily cap, first-finder claims, the area query.
import {
  BOTTLE_DAILY_MAX,
  BOTTLE_ID_RE,
  BOTTLE_LIFE_MS,
  BOTTLE_QUERY_MAX,
  DAILY_ERROR,
  TAKEN_ERROR,
  type WireBottle,
} from '../src/shared/bottles.ts';
import type { CellRef } from '../src/shared/discoveries.ts';
import { MAX_PHRASES, isPhraseId } from '../src/shared/phrases.ts';
import { clearOfIslands } from '../src/bottles/spawn.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import type { Db } from './db.ts';
import { cellsBox } from './lanterns.ts';

export type Result<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };

const DAY_MS = 86_400_000;
const fin = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e7 ? v : null;

/** Validates and stores a throw. Retrying the same id by the same player is a no-op success. */
export function throwBottle(db: Db, playerId: string, body: Record<string, unknown>, now: number): Result<object> {
  const id = body.id;
  if (typeof id !== 'string' || !BOTTLE_ID_RE.test(id)) return { ok: false, status: 422, error: 'Bad bottle id' };
  const prior = db.bottleById(id);
  if (prior) return prior.playerId === playerId ? { ok: true } : { ok: false, status: 409, error: 'Id taken' };
  const ph = body.phrases;
  if (
    !Array.isArray(ph) ||
    ph.length < 1 ||
    ph.length > MAX_PHRASES ||
    !ph.every(isPhraseId) ||
    new Set(ph).size !== ph.length
  )
    return { ok: false, status: 422, error: 'Bad phrases' };
  const x = fin(body.x),
    z = fin(body.z);
  if (x === null || z === null) return { ok: false, status: 422, error: 'Bad position' };
  if (!clearOfIslands(x, z, WORLD_SEED)) return { ok: false, status: 422, error: 'Bottles go into open water' };
  // 409, not 429: the client drops a refused throw instead of retrying (and blocking its queue) forever
  if (db.bottlesThrownSince(playerId, now - DAY_MS) >= BOTTLE_DAILY_MAX)
    return { ok: false, status: 409, error: DAILY_ERROR };
  db.insertBottle({ id, playerId, phrases: JSON.stringify(ph), x, z, createdAt: now, foundBy: null, foundAt: null });
  return { ok: true };
}

/** Unfound, unexpired bottles of other players inside these cells, newest first, bounded. */
export function bottlesIn(db: Db, cells: readonly CellRef[], now: number, me: string): WireBottle[] {
  const [x0, x1, z0, z1] = cellsBox(cells);
  return db.bottlesIn(x0, x1, z0, z1, now - BOTTLE_LIFE_MS, me, BOTTLE_QUERY_MAX).map((b) => ({
    id: b.id,
    phrases: JSON.parse(b.phrases) as string[],
    x: b.x,
    z: b.z,
    by: b.name,
    at: Math.floor(b.createdAt / DAY_MS) * DAY_MS, // the day, not the minute (privacy)
  }));
}

/** First finder wins. The finder retrying gets success again; the sender cannot claim their own. */
export function foundBottle(db: Db, playerId: string, id: string, now: number): Result<object> {
  const b = db.bottleById(id);
  if (!b || b.createdAt < now - BOTTLE_LIFE_MS) return { ok: false, status: 410, error: 'Gone' };
  if (b.playerId === playerId) return { ok: false, status: 422, error: 'Your own bottle' };
  if (b.foundBy === playerId) return { ok: true };
  if (!db.claimBottle(id, playerId, now, now - BOTTLE_LIFE_MS)) return { ok: false, status: 409, error: TAKEN_ERROR };
  return { ok: true };
}

/** Drops expired bottles (queries already ignore them; this keeps the table small). */
export const pruneBottles = (db: Db, now: number): number => db.pruneBottles(now - BOTTLE_LIFE_MS);
