// Shared constellations on the server: one current constellation for everyone (the lowest incomplete), stars found first-come,
// accepted only while that star is really twinkling (the same pure twinkle the clients use) at night under a clear shared sky.
import { SKY_DONE_MAX, SKY_K_MAX, SKY_TAKEN_ERROR, type SkyRes } from '../src/shared/sky.ts';
import { constellation, starCount, TWINKLE_EVERY, twinkleAt } from '../src/sky/constellations.ts';
import { makeWeather, weatherAt } from '../src/sky/weather.ts';
import { WORLD_EPOCH_MS } from '../src/world/clock.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import type { Db } from './db.ts';

type Fail = { ok: false; status: number; error: string };
const DAY_MS = 86_400_000;
/** A star counts as twinkling if it was within this many seconds of receipt (network and hold-time slack). */
export const TWINKLE_SLACK_S = 6;
/** A find made offline may be posted this long afterwards: it is judged at the time the client says it happened. */
export const LATE_MS = 3_600_000;
/** An `at` older than this must not predate the newest stored find of its constellation (no back-filling history). */
export const FRESH_MS = 10_000;
const SLOT_MS = TWINKLE_EVERY * 1000;
const slotStart = (t: number): number => WORLD_EPOCH_MS + Math.floor((t - WORLD_EPOCH_MS) / SLOT_MS) * SLOT_MS;
const weather = makeWeather();

const day = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

/** The lowest constellation without all its stars (only the current one ever gets finds, so the lower ones are whole). */
export function currentK(db: Db): number {
  const n = new Map(db.skyTotals().map((t) => [t.k, t.n]));
  let k = 0;
  while ((n.get(k) ?? 0) >= starCount(k, WORLD_SEED)) k++;
  return k;
}

export function skyOf(db: Db, me: string | null): SkyRes {
  const k = currentK(db);
  const mine = new Map(me ? db.skyMine(me).map((m) => [m.k, m.n]) : []);
  return {
    k,
    found: db.skyFinds(k).map((f) => ({
      k,
      i: f.i,
      by: f.name,
      at: day(f.at),
      slot: Math.floor((f.at - WORLD_EPOCH_MS) / SLOT_MS),
      you: f.playerId === me,
    })),
    completed: db
      .skyTotals()
      .filter((t) => t.k < k)
      .slice(-SKY_DONE_MAX)
      .map((t) => ({ k: t.k, name: constellation(t.k, WORLD_SEED).name, at: day(t.last), mine: mine.get(t.k) ?? 0 })),
  };
}

/** Is star `i` of constellation `k` twinkling around `t`? The mask is the one at the start of t's slot, like the clients'. */
function twinkling(finds: readonly { i: number; at: number }[], k: number, i: number, t: number): boolean {
  const c = constellation(k, WORLD_SEED),
    from = slotStart(t);
  let mask = 0;
  for (const f of finds) if (f.at < from) mask |= 1 << f.i;
  const ws = (t - WORLD_EPOCH_MS) / 1000;
  return [0, -TWINKLE_SLACK_S, TWINKLE_SLACK_S].some(
    (d) => twinkleAt(ws + d, c, mask, weatherAt(ws + d, WORLD_SEED, weather)) === i,
  );
}

/** First wins. `skipTwinkle` is the dev-only SKY_DEBUG switch (the check on the sky is skipped, everything else stays). */
export function placeStar(
  db: Db,
  playerId: string,
  body: Record<string, unknown>,
  now: number,
  skipTwinkle = false,
): { ok: true; completed: boolean } | Fail {
  const { k, i } = body;
  if (typeof k !== 'number' || !Number.isInteger(k) || k < 0 || k > SKY_K_MAX)
    return { ok: false, status: 422, error: 'Bad k' };
  const n = starCount(k, WORLD_SEED);
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= n)
    return { ok: false, status: 422, error: 'Bad star' };
  const prior = db.skyFind(k, i);
  if (prior)
    return prior.playerId === playerId
      ? { ok: true, completed: false }
      : { ok: false, status: 409, error: SKY_TAKEN_ERROR };
  if (k !== currentK(db)) return { ok: false, status: 422, error: 'Not the current constellation' };
  // judged when it happened: now, or the client's own find time (at most LATE_MS old, never in the future)
  const claimed = body.at;
  let t = now;
  if (claimed !== undefined) {
    if (typeof claimed !== 'number' || !Number.isFinite(claimed) || claimed < now - LATE_MS)
      return { ok: false, status: 422, error: 'Bad time' };
    t = Math.min(claimed, now);
  }
  const finds = db.skyFinds(k),
    newest = finds.reduce((m, f) => Math.max(m, f.at), 0);
  if (!skipTwinkle && t < now - FRESH_MS && t < newest) return { ok: false, status: 422, error: 'Too late' };
  // one find per twinkle slot for everyone: the window shows one star, so a second find in it is a cheat
  const from = slotStart(t);
  if (!skipTwinkle && (finds.some((f) => f.at >= from && f.at < from + SLOT_MS) || newest > t))
    return { ok: false, status: 422, error: 'This slot already has a find' };
  if (!skipTwinkle && !twinkling(finds, k, i, t))
    return { ok: false, status: 422, error: 'That star is not twinkling' };
  if (!db.skyInsert(k, i, playerId, t)) return { ok: false, status: 409, error: SKY_TAKEN_ERROR };
  return { ok: true, completed: finds.length + 1 >= n };
}
