// Landed fish on the server: validated against the species table, judged against the shared clock, weather, moon and festivals
// (location is not checked), counted per species; the first catcher of a species is remembered.
import { matches } from '../src/fishing/roll.ts';
import { speciesById } from '../src/fishing/species.ts';
import { CATCH_ID_RE, CATCH_TAKEN_ERROR, type FishRes } from '../src/shared/fish.ts';
import { makeWeather, weatherAt } from '../src/sky/weather.ts';
import { festivalAt } from '../src/world/festival.ts';
import { worldClock, type WorldClock } from '../src/world/clock.ts';
import { WORLD_SEED } from '../src/world/state.ts';
import type { ThemeId } from '../src/world/themes.ts';
import type { Db } from './db.ts';

type Fail = { ok: false; status: number; error: string };
const DAY_MS = 86_400_000;
/** A catch may be posted this long after it happened (offline queue). */
export const OLD_MS = 7 * DAY_MS;
/** A conditional or legend catch must be at most this old, so its conditions can be judged by the shared state. */
export const LATE_MS = 3_600_000;
/** The conditions may hold up to this many seconds either side of the claimed time (clock sync, reel time, weather fades). */
export const COND_SLACK_S = 30;
/** First-catch credit for a conditional or legend fish needs a live WebSocket position at most this old. */
export const CATCH_POS_FRESH_MS = 10 * 60_000;
/** A player earns first-catch credit for at most one legend per this window (extra legends still count). */
export const LEGEND_WINDOW_MS = 2 * 3_600_000;
const weather = makeWeather();
const clock = { worldSec: 0, day: 0, hour: 0, moon: 0, night: false } as WorldClock;
const day = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

/** Could this species bite at world time `ms`? Hour, weather, moon and festival only: the place cannot be judged, so any water and theme it allows count. */
export function biteable(id: string, ms: number): boolean {
  const sp = speciesById(id)!;
  const celebrating: ThemeId[] = [];
  return [0, -COND_SLACK_S, COND_SLACK_S].some((d) => {
    const t = ms + d * 1000;
    worldClock(t, clock);
    weatherAt(clock.worldSec, WORLD_SEED, weather);
    festivalAt(clock.worldSec, celebrating);
    return (sp.when.water ?? (['open'] as const)).some((water) =>
      (sp.when.themes ?? [null]).some((theme) =>
        matches(sp.when, {
          water,
          theme,
          hour: clock.hour,
          weather: weather.state,
          moon: clock.moon,
          festival: theme === null ? celebrating.length > 0 : celebrating.includes(theme),
        }),
      ),
    );
  });
}

/** Idempotent by id. `skipConditions` is the dev-only FISH_DEBUG switch (everything else still applies). */
export function recordCatch(
  db: Db,
  playerId: string,
  body: Record<string, unknown>,
  now: number,
  /** The player has a live WebSocket position (`ctx.positions`) at most CATCH_POS_FRESH_MS old. */
  live: boolean,
  skipConditions = false,
): { ok: true; first: boolean; count: number } | Fail {
  const { id, species, size, at } = body;
  if (typeof id !== 'string' || !CATCH_ID_RE.test(id)) return { ok: false, status: 422, error: 'Bad id' };
  const sp = typeof species === 'string' ? speciesById(species) : undefined;
  if (!sp) return { ok: false, status: 422, error: 'Unknown species' };
  const answer = (): { ok: true; first: boolean; count: number } => {
    const s = db.catchStat(sp.id)!;
    return { ok: true, first: s.firstId === id, count: s.count };
  };
  const prior = db.catchById(id);
  if (prior)
    return prior.playerId === playerId && prior.species === sp.id
      ? answer()
      : { ok: false, status: 409, error: CATCH_TAKEN_ERROR };
  if (typeof size !== 'number' || !Number.isInteger(size) || size < sp.cm[0] || size > sp.cm[1])
    return { ok: false, status: 422, error: 'Bad size' };
  let t = now;
  if (at !== undefined) {
    if (typeof at !== 'number' || !Number.isFinite(at) || at < now - OLD_MS)
      return { ok: false, status: 422, error: 'Bad time' };
    t = Math.min(at, now);
  }
  if (sp.rarity !== 'common' && !skipConditions) {
    if (t < now - LATE_MS) return { ok: false, status: 422, error: 'Too late' };
    if (!biteable(sp.id, t)) return { ok: false, status: 422, error: 'Not biting then' };
  }
  // prestige: only a sailor really at sea (not a script posting catches) and not farming legends can be first
  const award =
    skipConditions ||
    sp.rarity === 'common' ||
    (live &&
      (sp.rarity !== 'legend' ||
        !db.catchSpeciesSince(playerId, t - LEGEND_WINDOW_MS).some((s) => speciesById(s)?.rarity === 'legend')));
  if (!db.insertCatch({ id, species: sp.id, playerId, at: t, size, award }))
    return { ok: false, status: 409, error: CATCH_TAKEN_ERROR };
  return answer();
}

/** Per species with catches: the count, and the first catcher (current name, day) once someone earned it. */
export function fishOf(db: Db, me: string | null): FishRes {
  return {
    fish: db.catchStats().map((s) => ({
      id: s.species,
      count: s.count,
      ...(s.name !== null && s.firstAt !== null ? { first: { by: s.name, at: day(s.firstAt) } } : {}),
      you: s.firstPlayerId === me,
    })),
  };
}
