// The fish log: per species the first catch (date, place, weather), how many, and the biggest. Global store, sanitized, capped, never throws.
import { MAX_DATE } from '../discovered.ts';
import { readGlobal, writeGlobal } from '../store.ts';
import { WEATHER_STATES, type WeatherState } from '../sky/weather.ts';
import { speciesById } from './species.ts';

export const FISH_KEY = 'sails:fish';
const MAX_PLACE = 48;

export interface FishEntry {
  id: string;
  /** First catch. */
  at: number;
  hour: number;
  place: string;
  weather: WeatherState;
  count: number;
  /** Biggest, cm. */
  biggest: number;
}
/** What a catch tells the log. */
export interface CatchInfo {
  id: string;
  cm: number;
  at: number;
  hour: number;
  place: string;
  weather: WeatherState;
}

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function sanitizeFish(raw: unknown): FishEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: FishEntry[] = [];
  for (const o of raw as unknown[]) {
    if (typeof o !== 'object' || o === null) continue;
    const { id, at, hour, place, weather, count, biggest } = o as Record<string, unknown>;
    const sp = typeof id === 'string' ? speciesById(id) : undefined;
    if (!sp || seen.has(sp.id)) continue;
    if (!fin(at) || at < 0 || at > MAX_DATE || !fin(count) || !fin(biggest) || !fin(hour)) continue;
    seen.add(sp.id);
    out.push({
      id: sp.id,
      at,
      hour: ((hour % 24) + 24) % 24,
      place: typeof place === 'string' ? place.replace(/\s+/g, ' ').trim().slice(0, MAX_PLACE) : '',
      weather: WEATHER_STATES.find((w) => w === weather) ?? 'clear',
      count: Math.min(1e6, Math.max(1, Math.floor(count))),
      biggest: Math.min(sp.cm[1] * 1.5, Math.max(1, Math.round(biggest))),
    });
  }
  return out;
}

export const loadFish = (storage?: Storage | null): FishEntry[] => readGlobal(FISH_KEY, sanitizeFish, storage);

/** Pure update of a log list: returns whether it was the first of its species and whether it is a new biggest. */
export function applyCatch(list: FishEntry[], c: CatchInfo): { first: boolean; biggest: boolean } {
  const e = list.find((x) => x.id === c.id);
  if (!e) {
    list.push({ id: c.id, at: c.at, hour: c.hour, place: c.place, weather: c.weather, count: 1, biggest: c.cm });
    return { first: true, biggest: true };
  }
  e.count++;
  const biggest = c.cm > e.biggest;
  if (biggest) e.biggest = c.cm;
  return { first: false, biggest };
}

/** Records a kept catch. `first`/`biggest` are false when nothing could be stored. */
export function recordCatch(c: CatchInfo, storage?: Storage | null): { first: boolean; biggest: boolean } {
  const list = loadFish(storage);
  const r = applyCatch(list, c);
  return writeGlobal(FISH_KEY, sanitizeFish(list), storage) ? r : { first: false, biggest: false };
}
