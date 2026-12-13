// Lantern rules on the server: night, once per in-game night, dock and id validation, the area query.
import { randomInt } from 'node:crypto';
import { nightOf } from '../src/lanterns/drift.ts';
import { dockTip } from '../src/requests/dock.ts';
import {
  DRIFT_PAD_M,
  LANTERN_ID_RE,
  LANTERN_LIFE_MS,
  NIGHT_TOLERANCE_MS,
  RELEASE_REACH_M,
  type WireLantern,
} from '../src/shared/lanterns.ts';
import type { CellRef } from '../src/shared/discoveries.ts';
import { worldClock } from '../src/world/clock.ts';
import { CELL } from '../src/world/gen.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import type { LanternRow, Db } from './db.ts';

export type ReleaseResult = { ok: true; lantern: LanternRow } | { ok: false; status: number; error: string };

const fin = (v: unknown, lim: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? v : null;

/** The in-game night `now` belongs to, allowing NIGHT_TOLERANCE_MS of skew either way; null by day. */
export function nightAt(now: number): number | null {
  for (const off of [0, -NIGHT_TOLERANCE_MS, NIGHT_TOLERANCE_MS]) {
    const c = worldClock(now + off, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });
    if (c.night) return nightOf(c.worldSec);
  }
  return null;
}

/** Validates and stores a release. Retrying the same id by the same player returns the stored lantern. */
export function release(db: Db, playerId: string, body: Record<string, unknown>, now: number): ReleaseResult {
  const id = body.id;
  if (typeof id !== 'string' || !LANTERN_ID_RE.test(id)) return { ok: false, status: 422, error: 'Bad lantern id' };
  const prior = db.lanternById(id);
  if (prior)
    return prior.playerId === playerId ? { ok: true, lantern: prior } : { ok: false, status: 409, error: 'Id taken' };
  const x = fin(body.x, 1e7),
    z = fin(body.z, 1e7),
    heading = fin(body.heading, 20);
  if (x === null || z === null || heading === null) return { ok: false, status: 422, error: 'Bad position' };
  const tip = typeof body.cityId === 'string' ? dockTip(body.cityId, WORLD_SEED, null) : null;
  if (!tip) return { ok: false, status: 422, error: 'Unknown dock' };
  if (Math.hypot(x - tip.x, z - tip.z) > RELEASE_REACH_M)
    return { ok: false, status: 422, error: 'Too far from the dock' };
  const night = nightAt(now);
  if (night === null) return { ok: false, status: 422, error: 'Lanterns are released at night' };
  if (body.night !== night) return { ok: false, status: 422, error: 'Not tonight' }; // a queued post from another night
  const lantern: LanternRow = { id, playerId, x, z, heading, releasedAt: now, seed: randomInt(2 ** 31), night };
  if (!db.insertLantern(lantern)) return { ok: false, status: 409, error: 'One lantern per night' };
  return { ok: true, lantern };
}

/** The world-space box [x0, x1, z0, z1] covering these cells. */
export function cellsBox(cells: readonly CellRef[]): [number, number, number, number] {
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity;
  for (const [cx, cz] of cells) {
    x0 = Math.min(x0, cx * CELL);
    x1 = Math.max(x1, (cx + 1) * CELL);
    z0 = Math.min(z0, cz * CELL);
    z1 = Math.max(z1, (cz + 1) * CELL);
  }
  return [x0, x1, z0, z1];
}

/** Unexpired lanterns released in or near these cells (they drift at most DRIFT_PAD_M), newest first, bounded. */
export function lanternsIn(db: Db, cells: readonly CellRef[], now: number, me: string | null): WireLantern[] {
  const [x0, x1, z0, z1] = cellsBox(cells);
  return db
    .lanternsIn(x0 - DRIFT_PAD_M, x1 + DRIFT_PAD_M, z0 - DRIFT_PAD_M, z1 + DRIFT_PAD_M, now - LANTERN_LIFE_MS)
    .map((l) => ({
      id: l.id,
      x: l.x,
      z: l.z,
      heading: l.heading,
      releasedAt: l.releasedAt,
      seed: l.seed,
      by: l.name,
      you: l.playerId === me,
    }));
}

/** Drops expired lanterns (the query already ignores them; this keeps the table small). */
export const pruneOld = (db: Db, now: number): number => db.pruneLanterns(now - LANTERN_LIFE_MS);
