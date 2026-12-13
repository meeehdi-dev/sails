// Stampbook content: a stamp per discovered city (per seed) plus global bonus stamps (requests, bottles, festivals, secrets).
import { MAX_DATE, loadDiscovered } from '../discovered.ts';
import { readGlobal, writeGlobal } from '../store.ts';
import { SECRET_KINDS, SECRET_NAMES } from '../world/secrets.ts';
import { cityById } from '../world/atlas.ts';
import { worldClock, type WorldClock } from '../world/clock.ts';
import { FESTIVALS } from '../world/festival.ts';
import type { ThemeId } from '../world/themes.ts';

export const BONUS_KEY = 'sails:stamps';
export const BONUS_KINDS = ['request', 'bottle', 'festival', 'secret'] as const;
export type BonusKind = (typeof BONUS_KINDS)[number];

export interface BonusStamp {
  kind: BonusKind;
  id: string;
  at: number;
  /** Optional ink override (festival stamps use gold). */
  ink?: string;
}

/** What the book draws. `hour` and `moon` are null for legacy city entries ("date unknown"). */
export interface StampView {
  /** Stable across sessions; seeds the wobble. */
  key: string;
  kind: 'city' | BonusKind;
  id: string;
  name: string;
  theme: ThemeId | null;
  at: number | null;
  hour: number | null;
  moon: number | null;
  ink?: string;
}

const MAX_BONUS = 1000,
  MAX_ID = 64,
  INK_RE = /^#[0-9a-f]{6}$/i;

export function sanitizeBonus(raw: unknown): BonusStamp[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: BonusStamp[] = [];
  for (const o of raw as unknown[]) {
    if (typeof o !== 'object' || o === null) continue;
    const { kind, id, at, ink } = o as Record<string, unknown>;
    if (!BONUS_KINDS.includes(kind as BonusKind) || typeof id !== 'string' || !id || id.length > MAX_ID) continue;
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0 || at > MAX_DATE) continue;
    const key = `${kind as string}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: kind as BonusKind, id, at, ...(typeof ink === 'string' && INK_RE.test(ink) ? { ink } : {}) });
    if (out.length >= MAX_BONUS) break;
  }
  return out;
}

export const loadBonus = (storage?: Storage | null): BonusStamp[] => readGlobal(BONUS_KEY, sanitizeBonus, storage);

/** Adds once per (kind, id); returns false if already there or the write failed. */
export function addBonus(s: BonusStamp, storage?: Storage | null): boolean {
  const list = loadBonus(storage);
  if (list.some((b) => b.kind === s.kind && b.id === s.id)) return false;
  return writeGlobal(BONUS_KEY, sanitizeBonus([...list, s]), storage);
}

const BONUS_NAME: Record<BonusKind, string> = {
  request: 'Delivery',
  bottle: 'Bottle',
  festival: 'Festival',
  secret: 'Secret spot',
};

/** Secret stamp ids start with the spot kind (`wreck:...`). */
const secretName = (id: string): string => {
  const k = SECRET_KINDS.find((x) => id.startsWith(`${x}:`));
  return k ? SECRET_NAMES[k] : BONUS_NAME.secret;
};

/** Festival stamp ids are `<theme>:<city id>`; the stamp carries the festival's name. */
export const festivalStampId = (theme: ThemeId, cityId: string): string => `${theme}:${cityId}`;
const festivalName = (id: string): string =>
  (FESTIVALS[id.split(':')[0] as ThemeId] ?? { name: BONUS_NAME.festival }).name;

const clockOf = (at: number): WorldClock => worldClock(at, { worldSec: 0, hour: 0, day: 0, moon: 0, night: false });

/** All stamps, unordered (the layout orders them). `force` is the ?city theme override. */
export function collectStamps(seed: number, force: ThemeId | null = null, storage?: Storage | null): StampView[] {
  const out: StampView[] = [];
  for (const e of loadDiscovered(seed, storage)) {
    const c = cityById(e.id, seed, force);
    if (c)
      out.push({
        key: `city:${seed}:${e.id}`,
        kind: 'city',
        id: e.id,
        name: c.name,
        theme: c.theme,
        at: e.at,
        hour: e.hour,
        moon: e.moon,
      });
  }
  for (const b of loadBonus(storage)) {
    const w = clockOf(b.at);
    out.push({
      key: `${b.kind}:${b.id}`,
      kind: b.kind,
      id: b.id,
      name: b.kind === 'secret' ? secretName(b.id) : b.kind === 'festival' ? festivalName(b.id) : BONUS_NAME[b.kind],
      theme: null,
      at: b.at,
      hour: w.hour,
      moon: w.moon,
      ...(b.ink ? { ink: b.ink } : {}),
    });
  }
  return out;
}
